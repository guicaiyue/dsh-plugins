// 内置官方 Tailscale（控制面）节点：用 tailscale.com/tsnet 在助手进程里跑一个网内节点，
// 把从 tailnet 拨到固定端口 48945 的 TCP 连接转给本机插件的回环端口。
//
// 与 tailcat 那条隧道完全独立：一个走自研的 tailcat 服务端，一个走官方控制面。
// 这里不碰系统里的 tailscale/tailscaled，所有身份保存在插件给的 tsnetDir 里，
// 重启后靠那份状态恢复同一个节点（所以 stop 只关服务器，绝不 logout）。
//
// 约束：
//   - auth key 只传给 tsnet.Server.AuthKey，绝不进日志/事件/stderr；
//     事件里的 error 只可能是下面这几个固定错误码。
//   - 启动（Up）可能等好几秒，不能占住命令循环或 launch 的串行队列（那条队列拿着
//     opMu 等 persist 回执，卡住它等于卡住 tailcat/P2P）。所以启动走自己的 goroutine，
//     状态由 tsnetManager 的互斥锁和 generation 号守住。

package main

import (
	"context"
	"errors"
	"io"
	"log"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"tailscale.com/ipn"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tsnet"
)

const (
	// tsnetPort 是 tailnet 上唯一开放的端口，插件据此拼线路地址。
	tsnetPort = 48945

	tsnetUpTimeout     = 45 * time.Second
	tsnetStatusTimeout = 2 * time.Second
	tsnetPollInterval  = 500 * time.Millisecond

	tsnetAuthKeyMax  = 512
	tsnetHostnameMax = 63
	tsnetDirMax      = 512

	tsnetDefaultHostname = "dsh"

	// 状态机状态。
	tsnetStateStopped  = "stopped"
	tsnetStateStarting = "starting"
	tsnetStateRunning  = "running"
	tsnetStateError    = "error"

	// 固定的 tsnet 错误码（事件里只出现这些）。
	errAlreadyRunning = "already-running"
	errNotRunning     = "not-running"
	errNeedsLogin     = "needs-login"
	errStateDir       = "state-dir-required"
	errListen         = "listen-failed"
)

// tsnetStatus 就是 stdout 上的 tsnetStatus 事件：字段严格固定，不多不少。
type tsnetStatus struct {
	Event    string `json:"event"`
	Running  bool   `json:"running"`
	State    string `json:"state"`
	Online   bool   `json:"online"`
	IP4      string `json:"ip4"`
	IP6      string `json:"ip6"`
	DNSName  string `json:"dnsName"`
	Hostname string `json:"hostname"`
	Port     int    `json:"port"`
	Error    string `json:"error"`
}

type tsnetConfig struct {
	Dir      string
	Hostname string
	AuthKey  string
}

// tsnetNode 是 tsnet.Server 在本文件里用到的那几个方法；测试用它换掉真后端。
type tsnetNode interface {
	Up(ctx context.Context) (*ipnstate.Status, error)
	Status(ctx context.Context) (*ipnstate.Status, error)
	Listen(network, addr string) (net.Listener, error)
	Close() error
}

// tsnetNewNode 造一个节点后端；测试留缝，默认接真 tsnet。
type tsnetNewNode func(tsnetConfig) tsnetNode

type realTSNetNode struct {
	srv *tsnet.Server
}

// tsnet 内部（如 tshttpproxy）会绕过 Logf/UserLogf 直接写标准 log。
// 助手进程里没有别的东西用标准 log，统一丢掉，保证 stderr 不出现任何日志/密钥。
var discardStdLogOnce sync.Once

func newRealTSNetNode(cfg tsnetConfig) tsnetNode {
	discardStdLogOnce.Do(func() { log.SetOutput(io.Discard) })
	return &realTSNetNode{srv: &tsnet.Server{
		Dir:          cfg.Dir,
		Hostname:     cfg.Hostname,
		AuthKey:      cfg.AuthKey,
		Ephemeral:    false,
		RunWebClient: false,
		// 日志一律丢弃：tsnet 的日志可能带环境里的东西，助手 stdout/stderr 都不给它。
		Logf:     func(string, ...any) {},
		UserLogf: func(string, ...any) {},
		// ControlURL 留空 = 官方 Tailscale 控制面。
	}}
}

func (n *realTSNetNode) Up(ctx context.Context) (*ipnstate.Status, error) {
	return n.srv.Up(ctx)
}

func (n *realTSNetNode) Status(ctx context.Context) (*ipnstate.Status, error) {
	lc, err := n.srv.LocalClient()
	if err != nil {
		return nil, err
	}
	return lc.Status(ctx)
}

func (n *realTSNetNode) Listen(network, addr string) (net.Listener, error) {
	return n.srv.Listen(network, addr)
}

func (n *realTSNetNode) Close() error { return n.srv.Close() }

type tsnetRequest struct {
	AuthKey  string
	Hostname string
	Dir      string
}

// parseTSNetRequest 校验一条 tsnetStart；返回的 code 是固定错误码，空串表示通过。
func parseTSNetRequest(cmd command) (tsnetRequest, string) {
	authKey := strings.TrimSpace(cmd.TSNetAuthKey)
	hostname := strings.TrimSpace(cmd.TSNetHostname)
	dir := strings.TrimSpace(cmd.TSNetDir)
	if len(authKey) > tsnetAuthKeyMax || len(hostname) > tsnetHostnameMax || len(dir) > tsnetDirMax {
		return tsnetRequest{}, errRequest
	}
	if strings.ContainsRune(hostname, 0) || strings.ContainsRune(dir, 0) {
		return tsnetRequest{}, errRequest
	}
	if hostname == "" {
		return tsnetRequest{}, errRequest
	}
	if dir == "" {
		return tsnetRequest{}, errStateDir
	}
	return tsnetRequest{AuthKey: authKey, Hostname: hostname, Dir: dir}, ""
}

// sanitizeTSNetHostname：小写，只留 [a-z0-9-]，折叠并修剪连字符，截到 63；
// 什么都不剩时退回 "dsh"。
func sanitizeTSNetHostname(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	var b strings.Builder
	lastHyphen := true // 开头不允许先出连字符
	for _, r := range name {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			lastHyphen = false
		default:
			if !lastHyphen {
				b.WriteByte('-')
				lastHyphen = true
			}
		}
	}
	out := strings.Trim(b.String(), "-")
	if len(out) > tsnetHostnameMax {
		out = strings.TrimRight(out[:tsnetHostnameMax], "-")
	}
	if out == "" {
		return tsnetDefaultHostname
	}
	return out
}

// extractTSNet 从状态里取事件要的那几个字段；状态可能为空（测试后端）。
func extractTSNet(st *ipnstate.Status, fallbackHost string) (ip4, ip6, dns, host string, online bool) {
	host = fallbackHost
	if st == nil {
		return "", "", "", host, false
	}
	ips := st.TailscaleIPs
	if len(ips) == 0 && st.Self != nil {
		ips = st.Self.TailscaleIPs
	}
	for _, ip := range ips {
		if !ip.IsValid() {
			continue
		}
		if ip.Is4() && ip4 == "" {
			ip4 = ip.String()
		} else if ip.Is6() && ip6 == "" {
			ip6 = ip.String()
		}
	}
	if st.Self != nil {
		dns = strings.TrimSuffix(st.Self.DNSName, ".")
		if st.Self.HostName != "" {
			host = st.Self.HostName
		}
		online = st.Self.Online
	} else if st.BackendState == ipn.Running.String() {
		online = true
	}
	return ip4, ip6, dns, host, online
}

// tsnetConns 记着这个节点名下的连接（进来的 tailnet 连接和拨回环的连接），
// 停节点时一起切断。
type tsnetConns struct {
	mu     sync.Mutex
	closed bool
	items  map[net.Conn]struct{}
}

func newTSNetConns() *tsnetConns {
	return &tsnetConns{items: map[net.Conn]struct{}{}}
}

func (c *tsnetConns) add(conn net.Conn) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return false
	}
	c.items[conn] = struct{}{}
	return true
}

func (c *tsnetConns) remove(conn net.Conn) {
	c.mu.Lock()
	delete(c.items, conn)
	c.mu.Unlock()
	_ = conn.Close()
}

func (c *tsnetConns) close() {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return
	}
	c.closed = true
	items := c.items
	c.items = nil
	c.mu.Unlock()
	for conn := range items {
		_ = conn.Close()
	}
}

// tsnetManager 管一个 tsnet 节点的完整生命周期。gen 在每次启动/停止时递增，
// 异步流程（Up/accept）只在 gen 还匹配时才允许改状态或发事件。
type tsnetManager struct {
	ctx       context.Context
	localPort int
	emitFn    func(any) error
	newNode   tsnetNewNode

	mu          sync.Mutex
	closed      bool
	active      bool
	state       string
	online      bool
	ip4         string
	ip6         string
	dnsName     string
	hostname    string
	errCode     string
	node        tsnetNode
	listener    net.Listener
	conns       *tsnetConns
	startCancel context.CancelFunc
	// closeWait 是上一次 stop 丢给后台的 node.Close 完成信号；下一次 start 的 run 先等它，
	// 避免两个 tsnet.Server 同时读写同一个状态目录（会登录失败或损坏持久身份）。
	closeWait chan struct{}
	gen         uint64
}

func newTSNetManager(parent context.Context, localPort int, emit func(any) error, newNode tsnetNewNode) *tsnetManager {
	if newNode == nil {
		newNode = newRealTSNetNode
	}
	return &tsnetManager{
		ctx:       parent,
		localPort: localPort,
		emitFn:    emit,
		newNode:   newNode,
		state:     tsnetStateStopped,
	}
}

// snapshotLocked 拼一份当前事件；调用方必须持有 mu。Running 表示管理器手里有节点
// （启动中/运行中/运行期后端报错但仍持有服务器），停止或启动失败后为 false。
func (m *tsnetManager) snapshotLocked() tsnetStatus {
	return tsnetStatus{
		Event:    "tsnetStatus",
		Running:  m.active,
		State:    m.state,
		Online:   m.online,
		IP4:      m.ip4,
		IP6:      m.ip6,
		DNSName:  m.dnsName,
		Hostname: m.hostname,
		Port:     tsnetPort,
		Error:    m.errCode,
	}
}

func (m *tsnetManager) emitError(code string) {
	m.mu.Lock()
	if m.active {
		snap := m.snapshotLocked()
		snap.Error = code
		m.mu.Unlock()
		_ = m.emitFn(snap)
		return
	}
	m.state = tsnetStateError
	m.errCode = code
	m.online = false
	snap := m.snapshotLocked()
	m.mu.Unlock()
	_ = m.emitFn(snap)
}

// start 入口在命令循环里同步跑：校验、占位、发 starting，然后丢给 goroutine。
// 不碰 opMu，也不在 launch 队列上。
func (m *tsnetManager) start(cmd command) {
	req, code := parseTSNetRequest(cmd)
	if code != "" {
		m.emitError(code)
		return
	}
	hostname := sanitizeTSNetHostname(req.Hostname)

	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	if m.active {
		snap := m.snapshotLocked()
		snap.Error = errAlreadyRunning
		m.mu.Unlock()
		_ = m.emitFn(snap)
		return
	}
	m.active = true
	m.state = tsnetStateStarting
	m.online = false
	m.ip4, m.ip6, m.dnsName = "", "", ""
	m.hostname = hostname
	m.errCode = ""
	m.gen++
	gen := m.gen
	upCtx, cancel := context.WithTimeout(m.ctx, tsnetUpTimeout)
	m.startCancel = cancel
	snap := m.snapshotLocked()
	m.mu.Unlock()

	_ = m.emitFn(snap)
	go m.run(gen, req, hostname, upCtx, cancel)
}

type tsnetUpResult struct {
	status *ipnstate.Status
	err    error
}

// run 是启动那一段的异步流程：先等 Up（带超时和 needs-login 探测），成功后开监听、
// 起 accept 循环。任何失败都不回显原始错误，只发固定错误码。
func (m *tsnetManager) run(gen uint64, req tsnetRequest, hostname string, ctx context.Context, cancel context.CancelFunc) {
	defer cancel()
	// 先等上一次 stop 的后台 Close 完成：同一 Dir 不允许两个 tsnet 节点同时跑。
	m.mu.Lock()
	wait := m.closeWait
	m.closeWait = nil
	m.mu.Unlock()
	if wait != nil {
		select {
		case <-wait:
		case <-ctx.Done():
			return
		}
	}
	node := m.newNode(tsnetConfig{Dir: req.Dir, Hostname: hostname, AuthKey: req.AuthKey})

	upCh := make(chan tsnetUpResult, 1)
	go func() {
		st, err := node.Up(ctx)
		upCh <- tsnetUpResult{status: st, err: err}
	}()

	// 没有 auth key 时，节点需要登录不会让 Up 返回（它会一直等 Running），
	// 所以自己轮询状态；连续两次看到 NeedsLogin 就判定 needs-login 并取消 Up。
	needsLogin := false
	loginHits := 0
	ticker := time.NewTicker(tsnetPollInterval)
	defer ticker.Stop()
	doneCh := ctx.Done()
	var upRes tsnetUpResult
waitUp:
	for {
		select {
		case upRes = <-upCh:
			break waitUp
		case <-ticker.C:
			if req.AuthKey != "" || ctx.Err() != nil {
				continue
			}
			sctx, scancel := context.WithTimeout(ctx, time.Second)
			st, err := node.Status(sctx)
			scancel()
			if err != nil || st == nil {
				continue
			}
			if st.BackendState == ipn.NeedsLogin.String() {
				loginHits++
				if loginHits >= 2 {
					needsLogin = true
					cancel()
				}
			} else if st.BackendState == ipn.Running.String() {
				loginHits = 0
			}
		case <-doneCh:
			// 只取消，不提前 Close（tsnet.Close 不能和 Start 并发）；等 Up 返回再收尾。
			doneCh = nil
		}
	}

	// 到这里 Start/Up 已经返回，可以安全 Close。
	if needsLogin || upRes.err != nil || ctx.Err() != nil {
		_ = node.Close()
		m.mu.Lock()
		if m.closed || m.gen != gen {
			// 已经被 stop/close 接管：状态由它们负责。
			m.mu.Unlock()
			return
		}
		m.active = false
		m.online = false
		m.node = nil
		switch {
		case needsLogin:
			m.state = tsnetStateError
			m.errCode = errNeedsLogin
		case ctx.Err() != nil && !errors.Is(ctx.Err(), context.DeadlineExceeded):
			// 进程级取消（不是 45s 超时）。
			m.state = tsnetStateStopped
			m.errCode = ""
		default:
			m.state = tsnetStateError
			m.errCode = errStart
		}
		snap := m.snapshotLocked()
		m.mu.Unlock()
		_ = m.emitFn(snap)
		return
	}

	ip4, ip6, dns, host, online := extractTSNet(upRes.status, hostname)

	ln, err := node.Listen("tcp", ":"+strconv.Itoa(tsnetPort))
	if err != nil {
		_ = node.Close()
		m.mu.Lock()
		if m.closed || m.gen != gen {
			m.mu.Unlock()
			return
		}
		m.active = false
		m.online = false
		m.node = nil
		m.state = tsnetStateError
		m.errCode = errListen
		snap := m.snapshotLocked()
		m.mu.Unlock()
		_ = m.emitFn(snap)
		return
	}

	conns := newTSNetConns()
	m.mu.Lock()
	if m.closed || m.gen != gen {
		m.mu.Unlock()
		_ = ln.Close()
		_ = node.Close()
		return
	}
	m.node = node
	m.listener = ln
	m.conns = conns
	m.state = tsnetStateRunning
	m.online = online
	m.ip4, m.ip6, m.dnsName, m.hostname = ip4, ip6, dns, host
	m.errCode = ""
	m.startCancel = nil
	snap := m.snapshotLocked()
	m.mu.Unlock()

	_ = m.emitFn(snap)
	go m.accept(gen, ln, conns)
}

func (m *tsnetManager) accept(gen uint64, ln net.Listener, conns *tsnetConns) {
	for {
		client, err := ln.Accept()
		if err != nil {
			if errors.Is(err, net.ErrClosed) {
				return
			}
			m.mu.Lock()
			alive := !m.closed && m.gen == gen && m.active
			m.mu.Unlock()
			if !alive {
				return
			}
			var ne net.Error
			if errors.As(err, &ne) && ne.Timeout() {
				continue
			}
			// 监听器已经不可用：结束循环，运行状态由 tsnetStatus 查询兜底。
			return
		}
		if !conns.add(client) {
			_ = client.Close()
			return
		}
		go func() {
			defer conns.remove(client)
			m.proxy(client, conns)
		}()
	}
}

// proxy 把一条 tailnet 进来的连接接到本机插件的回环端口，双向拷贝。
func (m *tsnetManager) proxy(client net.Conn, conns *tsnetConns) {
	remote, err := (&net.Dialer{Timeout: 10 * time.Second}).Dial("tcp",
		net.JoinHostPort("127.0.0.1", strconv.Itoa(m.localPort)))
	if err != nil {
		return
	}
	if !conns.add(remote) {
		_ = remote.Close()
		return
	}
	defer conns.remove(remote)
	var wg sync.WaitGroup
	wg.Add(2)
	pipe := func(dst, src net.Conn) {
		defer wg.Done()
		_, _ = io.Copy(dst, src)
		_ = dst.Close()
	}
	go pipe(remote, client)
	go pipe(client, remote)
	wg.Wait()
}

// stop 只关服务器/监听器/连接，绝不 logout：节点身份留在 tsnetDir 里，下次 start
// 不带 auth key 也能回到同一个节点。重活（node.Close）丢到 goroutine，命令循环不等它。
func (m *tsnetManager) stop() {
	m.mu.Lock()
	if m.closed || !m.active {
		snap := m.snapshotLocked()
		snap.Running = false
		snap.State = tsnetStateStopped
		snap.Online = false
		snap.IP4, snap.IP6, snap.DNSName = "", "", ""
		snap.Error = errNotRunning
		m.mu.Unlock()
		_ = m.emitFn(snap)
		return
	}
	m.gen++
	m.active = false
	if m.startCancel != nil {
		m.startCancel()
		m.startCancel = nil
	}
	node, ln, conns := m.node, m.listener, m.conns
	m.node, m.listener, m.conns = nil, nil, nil
	var closeDone chan struct{}
	if node != nil {
		closeDone = make(chan struct{})
		m.closeWait = closeDone
	}
	m.state = tsnetStateStopped
	m.online = false
	m.ip4, m.ip6, m.dnsName = "", "", ""
	m.errCode = ""
	snap := m.snapshotLocked()
	m.mu.Unlock()

	if ln != nil {
		_ = ln.Close()
	}
	if conns != nil {
		conns.close()
	}
	if node != nil {
		go func() { _ = node.Close(); close(closeDone) }()
	}
	_ = m.emitFn(snap)
}

// queryStatus 回答 tsnetStatus：没起节点时同步回当前快照（保证和命令顺序一致）；
// 运行中时另起 goroutine，用 2s 超时取一次新鲜状态，取不到就退回快照。
func (m *tsnetManager) queryStatus() {
	m.mu.Lock()
	node := m.node
	gen := m.gen
	queryable := !m.closed && m.active && node != nil &&
		(m.state == tsnetStateRunning || m.state == tsnetStateError)
	snap := m.snapshotLocked()
	m.mu.Unlock()

	if !queryable {
		_ = m.emitFn(snap)
		return
	}

	go func() {
		ctx, cancel := context.WithTimeout(m.ctx, tsnetStatusTimeout)
		defer cancel()
		st, err := node.Status(ctx)
		if err != nil || st == nil {
			_ = m.emitFn(snap)
			return
		}

		ip4, ip6, dns, host, online := extractTSNet(st, snap.Hostname)

		m.mu.Lock()
		if m.closed || m.gen != gen || !m.active || m.node == nil {
			cur := m.snapshotLocked()
			m.mu.Unlock()
			_ = m.emitFn(cur)
			return
		}
		switch st.BackendState {
		case ipn.Running.String():
			m.state = tsnetStateRunning
			m.errCode = ""
			m.online = online
			m.ip4, m.ip6, m.dnsName, m.hostname = ip4, ip6, dns, host
		case ipn.NeedsLogin.String():
			m.state = tsnetStateError
			m.errCode = errNeedsLogin
			m.online = false
		default:
			m.state = tsnetStateError
			m.errCode = errStart
			m.online = false
		}
		out := m.snapshotLocked()
		m.mu.Unlock()
		_ = m.emitFn(out)
	}()
}

// close 是进程退出时的收尾：不要求节点保持在线，关掉服务器/监听器/所有连接。
func (m *tsnetManager) close() {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	m.closed = true
	m.gen++
	m.active = false
	if m.startCancel != nil {
		m.startCancel()
		m.startCancel = nil
	}
	node, ln, conns := m.node, m.listener, m.conns
	m.node, m.listener, m.conns = nil, nil, nil
	m.state = tsnetStateStopped
	m.online = false
	m.mu.Unlock()

	if ln != nil {
		_ = ln.Close()
	}
	if conns != nil {
		conns.close()
	}
	if node != nil {
		_ = node.Close()
	}
	// 启动中的节点由 run goroutine 在 Up 返回后自己 Close（gen 已失效，它不会发事件）。
}
