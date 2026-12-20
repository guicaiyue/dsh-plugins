// tsnet 内置节点：命令校验、主机名清洗、状态机与协议形状。
//
// 真的连官方控制面需要 auth key 和网络，这里不碰；用 fakeTSNetNode 顶替 tsnet.Server
// 那四个方法，把「启动中 → 运行 → 停止 / 出错」的每条路径和事件字段钉死。
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/netip"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"tailscale.com/ipn"
	"tailscale.com/ipn/ipnstate"
)

func TestParseTSNetRequest(t *testing.T) {
	longHost := strings.Repeat("a", 64)
	longDir := strings.Repeat("/", 513)
	cases := []struct {
		name string
		cmd  command
		code string
	}{
		{"valid with key", command{TSNetAuthKey: "tskey-auth-123", TSNetHostname: "dsh-home", TSNetDir: "/tmp/state"}, ""},
		{"valid without key", command{TSNetHostname: "dsh-home", TSNetDir: "/tmp/state"}, ""},
		{"trims whitespace", command{TSNetAuthKey: "  tskey-auth-1 ", TSNetHostname: " host ", TSNetDir: " /tmp/s "}, ""},
		{"empty hostname", command{TSNetHostname: "", TSNetDir: "/tmp/state"}, errRequest},
		{"empty dir", command{TSNetHostname: "h", TSNetDir: ""}, errStateDir},
		{"hostname too long", command{TSNetHostname: longHost, TSNetDir: "/tmp/state"}, errRequest},
		{"dir too long", command{TSNetHostname: "h", TSNetDir: longDir}, errRequest},
		{"auth key too long", command{TSNetAuthKey: strings.Repeat("k", 513), TSNetHostname: "h", TSNetDir: "/d"}, errRequest},
		{"auth key at limit", command{TSNetAuthKey: strings.Repeat("k", 512), TSNetHostname: "h", TSNetDir: "/d"}, ""},
		{"nul in dir", command{TSNetHostname: "h", TSNetDir: "/d\x00x"}, errRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req, code := parseTSNetRequest(tc.cmd)
			if code != tc.code {
				t.Fatalf("code = %q, want %q", code, tc.code)
			}
			if code == "" && req.Dir == "" {
				t.Fatal("valid request has empty dir")
			}
		})
	}
}

func TestSanitizeTSNetHostname(t *testing.T) {
	cases := map[string]string{
		"":                             "dsh",
		"   ":                          "dsh",
		"---":                          "dsh",
		"!!!":                          "dsh",
		"My-Host":                      "my-host",
		"  Foo_Bar!!  ":                "foo-bar",
		"a--b---c":                     "a-b-c",
		"-dsh-phone-":                  "dsh-phone",
		"UPPER123":                     "upper123",
		"Dsh.Phone":                    "dsh-phone",
		strings.Repeat("a", 80):        strings.Repeat("a", 63),
		strings.Repeat("a", 62) + "-x": strings.Repeat("a", 62),
		strings.Repeat("ab", 40):       strings.Repeat("ab", 31) + "a",
	}
	for in, want := range cases {
		if got := sanitizeTSNetHostname(in); got != want {
			t.Errorf("sanitizeTSNetHostname(%q) = %q, want %q", in, got, want)
		}
	}
}

// fakeTSNetNode 顶替 tsnet.Server：Up 可以卡住等放行或 context 取消，Status 由测试控制。
type fakeTSNetNode struct {
	cfg        tsnetConfig
	upBlock    bool
	upStatus   *ipnstate.Status
	upErr      error
	listenErr  error
	statusFn   func(context.Context) (*ipnstate.Status, error)
	mu         sync.Mutex
	listener   net.Listener
	closeCount atomic.Int32
}

func (n *fakeTSNetNode) Up(ctx context.Context) (*ipnstate.Status, error) {
	if n.upBlock {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	return n.upStatus, n.upErr
}

func (n *fakeTSNetNode) Status(ctx context.Context) (*ipnstate.Status, error) {
	if n.statusFn != nil {
		return n.statusFn(ctx)
	}
	if n.upStatus != nil {
		return n.upStatus, nil
	}
	return &ipnstate.Status{BackendState: ipn.NeedsLogin.String()}, nil
}

func (n *fakeTSNetNode) Listen(network, addr string) (net.Listener, error) {
	if n.listenErr != nil {
		return nil, n.listenErr
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	n.mu.Lock()
	n.listener = ln
	n.mu.Unlock()
	return ln, nil
}

func (n *fakeTSNetNode) listenerAddr() string {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.listener == nil {
		return ""
	}
	return n.listener.Addr().String()
}

func (n *fakeTSNetNode) Close() error {
	n.closeCount.Add(1)
	n.mu.Lock()
	ln := n.listener
	n.listener = nil
	n.mu.Unlock()
	if ln != nil {
		return ln.Close()
	}
	return nil
}

type fakeTSNetFactory struct {
	mu    sync.Mutex
	nodes []*fakeTSNetNode
	make  func(cfg tsnetConfig) *fakeTSNetNode
}

func (f *fakeTSNetFactory) New(cfg tsnetConfig) tsnetNode {
	n := f.make(cfg)
	n.cfg = cfg
	f.mu.Lock()
	f.nodes = append(f.nodes, n)
	f.mu.Unlock()
	return n
}

func (f *fakeTSNetFactory) last() *fakeTSNetNode {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.nodes) == 0 {
		return nil
	}
	return f.nodes[len(f.nodes)-1]
}

func (f *fakeTSNetFactory) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.nodes)
}

func runningStatus(ip4, dns, host string) *ipnstate.Status {
	st := &ipnstate.Status{BackendState: ipn.Running.String(), TailscaleIPs: []netip.Addr{}}
	if ip4 != "" {
		st.TailscaleIPs = append(st.TailscaleIPs, netip.MustParseAddr(ip4))
	}
	st.TailscaleIPs = append(st.TailscaleIPs, netip.MustParseAddr("fd7a:115c:a1e0::1"))
	st.Self = &ipnstate.PeerStatus{
		HostName:     host,
		DNSName:      dns,
		Online:       true,
		TailscaleIPs: append([]netip.Addr(nil), st.TailscaleIPs...),
	}
	return st
}

type statusSink struct {
	ch     chan []byte
	mu     sync.Mutex
	allRaw []string
}

func newStatusSink() *statusSink {
	return &statusSink{ch: make(chan []byte, 128)}
}

func (s *statusSink) emit(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	s.mu.Lock()
	s.allRaw = append(s.allRaw, string(b))
	s.mu.Unlock()
	s.ch <- b
	return nil
}

func (s *statusSink) contains(sub string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return strings.Contains(strings.Join(s.allRaw, "\n"), sub)
}

func newTestManager(t *testing.T, localPort int, newNode tsnetNewNode) (*tsnetManager, *statusSink, context.CancelFunc) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	sink := newStatusSink()
	m := newTSNetManager(ctx, localPort, sink.emit, newNode)
	t.Cleanup(func() {
		m.close()
		cancel()
	})
	return m, sink, cancel
}

// waitStatus 读事件直到出现一条满足谓词的 tsnetStatus；顺便检查每一条的字段形状。
func waitStatus(t *testing.T, sink *statusSink, timeout time.Duration, match func(map[string]any) bool) map[string]any {
	t.Helper()
	deadline := time.After(timeout)
	for {
		select {
		case raw := <-sink.ch:
			fields := checkTSNetShape(t, raw)
			if match(fields) {
				return fields
			}
		case <-deadline:
			t.Fatalf("timed out waiting for tsnetStatus; raw events: %v", sink.allRaw)
		}
	}
}

func checkTSNetShape(t *testing.T, raw []byte) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("event is not JSON: %v (%s)", err, raw)
	}
	want := []string{"event", "running", "state", "online", "ip4", "ip6", "dnsName", "hostname", "port", "error"}
	if len(m) != len(want) {
		t.Fatalf("tsnetStatus has %d keys, want exactly %d: %s", len(m), len(want), raw)
	}
	for _, k := range want {
		if _, ok := m[k]; !ok {
			t.Fatalf("tsnetStatus missing key %q: %s", k, raw)
		}
	}
	if m["event"] != "tsnetStatus" {
		t.Fatalf("event = %v", m["event"])
	}
	if m["port"] != float64(tsnetPort) {
		t.Fatalf("port = %v, want %d", m["port"], tsnetPort)
	}
	return m
}

func startTSNet(m *tsnetManager, authKey, hostname, dir string) {
	m.start(command{
		Command:       "tsnetStart",
		TSNetAuthKey:  authKey,
		TSNetHostname: hostname,
		TSNetDir:      dir,
	})
}

func TestTSNetStartRunStopLifecycle(t *testing.T) {
	const secret = "tskey-auth-supersecret-123"
	factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
		return &fakeTSNetNode{upStatus: runningStatus("100.64.0.5", "dsh-myhost.tail1234.ts.net.", "dsh-myhost")}
	}}
	m, sink, _ := newTestManager(t, 19446, factory.New)

	startTSNet(m, secret, "  Dsh_MyHost!! ", "/tmp/tsnet-state")

	starting := waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "starting" })
	if starting["running"] != true || starting["error"] != "" || starting["hostname"] != "dsh-myhost" {
		t.Fatalf("unexpected starting status: %v", starting)
	}

	running := waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "running" })
	if running["running"] != true || running["online"] != true {
		t.Fatalf("running status flags wrong: %v", running)
	}
	if running["ip4"] != "100.64.0.5" || running["ip6"] != "fd7a:115c:a1e0::1" {
		t.Fatalf("ip fields wrong: %v", running)
	}
	if running["dnsName"] != "dsh-myhost.tail1234.ts.net" {
		t.Fatalf("dnsName = %v", running["dnsName"])
	}
	if running["hostname"] != "dsh-myhost" || running["error"] != "" {
		t.Fatalf("hostname/error wrong: %v", running)
	}

	node := factory.last()
	if node.cfg.Dir != "/tmp/tsnet-state" || node.cfg.Hostname != "dsh-myhost" || node.cfg.AuthKey != secret {
		t.Fatalf("backend config wrong: %+v", node.cfg)
	}

	// 状态查询走 LocalClient 取新鲜值。
	sink2 := newStatusSink()
	m.emitFn = sink2.emit
	node.statusFn = func(context.Context) (*ipnstate.Status, error) {
		return runningStatus("100.64.0.9", "dsh-myhost.tail1234.ts.net.", "dsh-myhost"), nil
	}
	m.queryStatus()
	fresh := waitStatus(t, sink2, 2*time.Second, func(f map[string]any) bool { return f["state"] == "running" })
	if fresh["ip4"] != "100.64.0.9" {
		t.Fatalf("status query did not refresh ip4: %v", fresh)
	}

	// 运行中再次 start → already-running，且不泄露 key、不新建后端。
	startTSNet(m, secret, "other", "/tmp/other")
	dup := waitStatus(t, sink2, 2*time.Second, func(f map[string]any) bool { return f["error"] == "already-running" })
	if dup["state"] != "running" || dup["running"] != true || dup["ip4"] != "100.64.0.9" {
		t.Fatalf("already-running status wrong: %v", dup)
	}
	if factory.count() != 1 {
		t.Fatalf("already-running created another node: %d", factory.count())
	}

	// stop：不发 logout，只关服务器/监听器，并报 stopped。
	addr := node.listenerAddr()
	if addr == "" {
		t.Fatal("fake listener address empty")
	}
	beforeClose := node.closeCount.Load()
	m.stop()
	stopped := waitStatus(t, sink2, 2*time.Second, func(f map[string]any) bool { return f["error"] == "" && f["state"] == "stopped" })
	if stopped["running"] != false || stopped["online"] != false || stopped["ip4"] != "" || stopped["dnsName"] != "" {
		t.Fatalf("stopped status wrong: %v", stopped)
	}
	deadline := time.Now().Add(2 * time.Second)
	for node.closeCount.Load() == beforeClose && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if node.closeCount.Load() == beforeClose {
		t.Fatal("node.Close was not called on stop")
	}
	if c, err := net.DialTimeout("tcp", addr, 200*time.Millisecond); err == nil {
		_ = c.Close()
		t.Fatal("listener still accepting after stop")
	}

	// 停止后可以再次启动（身份目录原样传下去）。
	node2 := &fakeTSNetNode{upStatus: runningStatus("100.64.0.5", "dsh-myhost.tail1234.ts.net.", "dsh-myhost")}
	factory2 := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode { return node2 }}
	m.newNode = factory2.New
	startTSNet(m, "", "dsh-myhost", "/tmp/tsnet-state")
	running2 := waitStatus(t, sink2, 2*time.Second, func(f map[string]any) bool { return f["state"] == "running" })
	if running2["error"] != "" {
		t.Fatalf("restart failed: %v", running2)
	}
	if node2.cfg.AuthKey != "" || node2.cfg.Dir != "/tmp/tsnet-state" {
		t.Fatalf("restart config wrong: %+v", node2.cfg)
	}

	if sink.contains(secret) || sink2.contains(secret) {
		t.Fatal("auth key leaked into emitted events")
	}
}

func TestTSNetNoAuthKeyNeedsLogin(t *testing.T) {
	factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
		return &fakeTSNetNode{
			upBlock: true,
			statusFn: func(context.Context) (*ipnstate.Status, error) {
				return &ipnstate.Status{BackendState: ipn.NeedsLogin.String()}, nil
			},
		}
	}}
	m, sink, _ := newTestManager(t, 19446, factory.New)
	startTSNet(m, "", "dsh-phone", "/tmp/tsnet-login")
	waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "starting" })
	errored := waitStatus(t, sink, 5*time.Second, func(f map[string]any) bool { return f["state"] == "error" })
	if errored["error"] != "needs-login" || errored["running"] != false || errored["online"] != false {
		t.Fatalf("needs-login status wrong: %v", errored)
	}
	deadline := time.Now().Add(2 * time.Second)
	for factory.last().closeCount.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if factory.last().closeCount.Load() == 0 {
		t.Fatal("node was not closed after needs-login")
	}
}

func TestTSNetWithAuthKeyDoesNotTripNeedsLogin(t *testing.T) {
	// 带 auth key 时，Up 期间的短暂 NeedsLogin 不该被判死；等 Up 返回 Running。
	factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
		return &fakeTSNetNode{upBlock: true}
	}}
	m, sink, _ := newTestManager(t, 19446, factory.New)
	startTSNet(m, "tskey-auth-valid", "dsh-k", "/tmp/tsnet-k")
	waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "starting" })
	time.Sleep(1200 * time.Millisecond) // 至少过两轮轮询
	m.mu.Lock()
	stateNow, activeNow := m.state, m.active
	m.mu.Unlock()
	if stateNow == "error" || !activeNow {
		t.Fatalf("auth-key start was tripped to error while Up in flight: state=%s", stateNow)
	}
	// 收尾：取消启动，避免 goroutine 挂着。
	m.stop()
	waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "stopped" })
}

func TestTSNetStartAndListenErrors(t *testing.T) {
	t.Run("up failed", func(t *testing.T) {
		factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
			return &fakeTSNetNode{upErr: errors.New("control: secret detail tskey-auth-leak")}
		}}
		m, sink, _ := newTestManager(t, 19446, factory.New)
		startTSNet(m, "tskey-auth-leak", "h", "/tmp/d")
		waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "starting" })
		errored := waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "error" })
		if errored["error"] != "start-failed" || errored["running"] != false {
			t.Fatalf("up failure status wrong: %v", errored)
		}
		if sink.contains("tskey-auth-leak") || sink.contains("secret detail") {
			t.Fatal("raw error or auth key leaked into event")
		}
	})

	t.Run("listen failed", func(t *testing.T) {
		factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
			return &fakeTSNetNode{
				upStatus:  runningStatus("100.64.0.5", "h.tail.ts.net.", "h"),
				listenErr: errors.New("listen blew up"),
			}
		}}
		m, sink, _ := newTestManager(t, 19446, factory.New)
		startTSNet(m, "tskey-auth-1", "h", "/tmp/d")
		waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "starting" })
		errored := waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "error" })
		if errored["error"] != "listen-failed" || errored["running"] != false {
			t.Fatalf("listen failure status wrong: %v", errored)
		}
		if sink.contains("listen blew up") {
			t.Fatal("raw listen error leaked into event")
		}
	})
}

func TestTSNetValidationAndNotRunning(t *testing.T) {
	m, sink, _ := newTestManager(t, 19446, (&fakeTSNetFactory{make: func(tsnetConfig) *fakeTSNetNode {
		return &fakeTSNetNode{upStatus: runningStatus("100.64.0.5", "h.tail.ts.net.", "h")}
	}}).New)

	// 未启动时 stop → not-running，状态仍是 stopped。
	m.stop()
	ev := waitStatus(t, sink, time.Second, func(f map[string]any) bool { return f["error"] == "not-running" })
	if ev["state"] != "stopped" || ev["running"] != false {
		t.Fatalf("not-running status wrong: %v", ev)
	}

	// 空目录 → state-dir-required。
	startTSNet(m, "tskey-auth-secret", "h", "")
	ev = waitStatus(t, sink, time.Second, func(f map[string]any) bool { return f["state"] == "error" })
	if ev["error"] != "state-dir-required" || ev["running"] != false {
		t.Fatalf("empty dir status wrong: %v", ev)
	}

	// 空主机名 → invalid-request。
	startTSNet(m, "tskey-auth-secret", "", "/tmp/d")
	ev = waitStatus(t, sink, time.Second, func(f map[string]any) bool { return f["error"] == "invalid-request" })
	if ev["state"] != "error" {
		t.Fatalf("empty hostname state wrong: %v", ev)
	}

	// 超长 auth key → invalid-request。
	startTSNet(m, strings.Repeat("k", 513), "h", "/tmp/d")
	ev = waitStatus(t, sink, time.Second, func(f map[string]any) bool { return f["error"] == "invalid-request" })
	if ev["state"] != "error" {
		t.Fatalf("long key state wrong: %v", ev)
	}

	// 未启动时 status 查询 → 当前 error 快照。
	m.queryStatus()
	ev = waitStatus(t, sink, time.Second, func(f map[string]any) bool { return f["state"] == "error" && f["error"] == "invalid-request" })
	_ = ev
	if sink.contains("tskey-auth-secret") {
		t.Fatal("auth key leaked")
	}
}

func TestTSNetStatusQueryTransitions(t *testing.T) {
	status := runningStatus("100.64.0.5", "dsh-myhost.tail.ts.net.", "dsh-myhost")
	factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
		return &fakeTSNetNode{upStatus: status, statusFn: func(context.Context) (*ipnstate.Status, error) {
			return status, nil
		}}
	}}
	m, sink, _ := newTestManager(t, 19446, factory.New)
	startTSNet(m, "tskey-auth-1", "dsh-myhost", "/tmp/state")
	waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "running" })
	node := factory.last()

	// 新鲜状态：换了 IP。
	fresh := runningStatus("100.64.0.8", "dsh-myhost.tail.ts.net.", "dsh-myhost")
	node.statusFn = func(context.Context) (*ipnstate.Status, error) { return fresh, nil }
	m.queryStatus()
	ev := waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "running" && f["ip4"] == "100.64.0.8" })
	if ev["online"] != true {
		t.Fatalf("online = %v", ev["online"])
	}

	// NeedsLogin → error/needs-login。
	node.statusFn = func(context.Context) (*ipnstate.Status, error) {
		return &ipnstate.Status{BackendState: ipn.NeedsLogin.String()}, nil
	}
	m.queryStatus()
	ev = waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "error" })
	if ev["error"] != "needs-login" || ev["online"] != false {
		t.Fatalf("needs-login query status wrong: %v", ev)
	}

	// Stopped → error/start-failed。
	node.statusFn = func(context.Context) (*ipnstate.Status, error) {
		return &ipnstate.Status{BackendState: ipn.Stopped.String()}, nil
	}
	m.queryStatus()
	ev = waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "error" })
	if ev["error"] != "start-failed" {
		t.Fatalf("stopped query status wrong: %v", ev)
	}

	// 后端恢复 Running → 状态回到 running。
	node.statusFn = func(context.Context) (*ipnstate.Status, error) {
		return runningStatus("100.64.0.10", "dsh-myhost.tail.ts.net.", "dsh-myhost"), nil
	}
	m.queryStatus()
	ev = waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "running" })
	if ev["ip4"] != "100.64.0.10" || ev["error"] != "" {
		t.Fatalf("recovered status wrong: %v", ev)
	}

	// 查询失败 → 退回快照（仍是 running）。
	node.statusFn = func(context.Context) (*ipnstate.Status, error) { return nil, errors.New("boom") }
	m.queryStatus()
	ev = waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "running" && f["ip4"] == "100.64.0.10" })
	_ = ev
}

func TestTSNetProxyForwarding(t *testing.T) {
	// 本机插件端口：一个回显服务。
	echo, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer echo.Close()
	go func() {
		for {
			c, err := echo.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				_, _ = io.Copy(c, c)
			}()
		}
	}()
	localPort := echo.Addr().(*net.TCPAddr).Port

	factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
		return &fakeTSNetNode{upStatus: runningStatus("100.64.0.5", "dsh-myhost.tail.ts.net.", "dsh-myhost")}
	}}
	m, sink, _ := newTestManager(t, localPort, factory.New)
	startTSNet(m, "tskey-auth-1", "dsh-myhost", "/tmp/state")
	waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "running" })

	node := factory.last()
	conn, err := net.Dial("tcp", node.listenerAddr())
	if err != nil {
		t.Fatalf("dial fake tailnet listener: %v", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := conn.Write([]byte("ping-tsnet")); err != nil {
		t.Fatalf("write: %v", err)
	}
	buf := make([]byte, len("ping-tsnet"))
	if _, err := io.ReadFull(conn, buf); err != nil {
		t.Fatalf("read echo: %v", err)
	}
	if string(buf) != "ping-tsnet" {
		t.Fatalf("echo = %q", buf)
	}

	// stop 必须切断已经建立的转发连接。
	m.stop()
	waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "stopped" })
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := conn.Read(buf); err == nil {
		t.Fatal("proxied connection stayed open after stop")
	}
}

func TestRunLoopTSNetIntegration(t *testing.T) {
	factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
		return &fakeTSNetNode{upStatus: runningStatus("100.64.0.5", "dsh-myhost.tail.ts.net.", "dsh-myhost")}
	}}
	stdin, feed := io.Pipe()
	read, stdout := io.Pipe()
	done := make(chan error, 1)
	go func() { done <- Run(stdin, stdout, Option{NewTSNet: factory.New}) }()

	events := make(chan map[string]any, 64)
	var seenMu sync.Mutex
	var seenRaw []string
	scannerDone := make(chan struct{})
	go func() {
		defer close(scannerDone)
		scanner := bufio.NewScanner(read)
		scanner.Buffer(make([]byte, 4096), lineLimit)
		for scanner.Scan() {
			line := scanner.Text()
			seenMu.Lock()
			seenRaw = append(seenRaw, line)
			seenMu.Unlock()
			var event map[string]any
			if json.Unmarshal([]byte(line), &event) == nil {
				events <- event
			}
		}
		close(events)
	}()

	write := func(v any) {
		t.Helper()
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := feed.Write(append(b, '\n')); err != nil {
			t.Fatalf("write command: %v", err)
		}
	}
	waitEvent := func(name string, match func(map[string]any) bool, timeout time.Duration) map[string]any {
		t.Helper()
		deadline := time.After(timeout)
		for {
			select {
			case ev, ok := <-events:
				if !ok {
					t.Fatal("event stream closed early")
				}
				if ev["event"] == name && (match == nil || match(ev)) {
					return ev
				}
			case <-deadline:
				t.Fatalf("timed out waiting for event %q", name)
			}
		}
	}

	write(map[string]any{"version": protoVersion, "localPort": 19446, "name": "tsnet-test", "state": nil, "allowedClients": []any{}})
	waitEvent("ready", nil, 5*time.Second)

	// tailcat 侧命令照常响应：tsnet 不占 launch 队列。
	write(map[string]any{"command": "p2pStatus"})
	waitEvent("p2pStatus", nil, 5*time.Second)

	write(map[string]any{
		"command": "tsnetStart", "tsnetAuthKey": "tskey-auth-integration-secret",
		"tsnetHostname": "Dsh-MyHost", "tsnetDir": "/tmp/tsnet-int",
	})
	start := waitEvent("tsnetStatus", func(ev map[string]any) bool { return ev["state"] == "starting" }, 5*time.Second)
	if start["running"] != true {
		t.Fatalf("starting event running = %v", start["running"])
	}
	running := waitEvent("tsnetStatus", func(ev map[string]any) bool { return ev["state"] == "running" }, 5*time.Second)
	if running["ip4"] != "100.64.0.5" || running["dnsName"] != "dsh-myhost.tail.ts.net" || running["port"] != float64(tsnetPort) {
		t.Fatalf("running event wrong: %v", running)
	}

	write(map[string]any{"command": "tsnetStatus"})
	waitEvent("tsnetStatus", func(ev map[string]any) bool { return ev["state"] == "running" && ev["ip4"] == "100.64.0.5" }, 5*time.Second)

	// 重复启动 → already-running。
	write(map[string]any{
		"command": "tsnetStart", "tsnetAuthKey": "tskey-auth-integration-secret",
		"tsnetHostname": "Dsh-MyHost", "tsnetDir": "/tmp/tsnet-int",
	})
	waitEvent("tsnetStatus", func(ev map[string]any) bool { return ev["error"] == "already-running" }, 5*time.Second)

	write(map[string]any{"command": "tsnetStop"})
	waitEvent("tsnetStatus", func(ev map[string]any) bool { return ev["state"] == "stopped" && ev["error"] == "" }, 5*time.Second)

	write(map[string]any{"command": "tsnetStop"})
	waitEvent("tsnetStatus", func(ev map[string]any) bool { return ev["state"] == "stopped" && ev["error"] == "not-running" }, 5*time.Second)

	// 关 stdin 让助手收尾，再检查所有 stdout 行里都没有 auth key。
	_ = feed.Close()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not exit after stdin closed")
	}
	_ = stdout.Close()
	<-scannerDone
	seenMu.Lock()
	all := strings.Join(seenRaw, "\n")
	seenMu.Unlock()
	if strings.Contains(all, "tskey-auth-integration-secret") {
		t.Fatalf("auth key leaked into stdout events: %s", all)
	}
	if !strings.Contains(all, `"event":"tsnetStatus"`) {
		t.Fatalf("no tsnetStatus event seen: %s", all)
	}
}

func TestTSNetFailedStartThenRetry(t *testing.T) {
	attempt := 0
	factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
		attempt++
		if attempt == 1 {
			return &fakeTSNetNode{upErr: errors.New("first attempt fails")}
		}
		return &fakeTSNetNode{upStatus: runningStatus("100.64.0.5", "h.tail.ts.net.", "h")}
	}}
	m, sink, _ := newTestManager(t, 19446, factory.New)
	startTSNet(m, "tskey-auth-1", "h", "/tmp/d")
	waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "error" && f["error"] == "start-failed" })
	startTSNet(m, "tskey-auth-1", "h", "/tmp/d")
	waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "running" })
	if attempt != 2 {
		t.Fatalf("attempts = %d, want 2", attempt)
	}
}

func TestTSNetStopWhileStarting(t *testing.T) {
	factory := &fakeTSNetFactory{make: func(cfg tsnetConfig) *fakeTSNetNode {
		return &fakeTSNetNode{upBlock: true}
	}}
	m, sink, _ := newTestManager(t, 19446, factory.New)
	startTSNet(m, "tskey-auth-1", "h", "/tmp/d")
	waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "starting" })
	waitCount := time.Now().Add(2 * time.Second)
	for factory.count() == 0 && time.Now().Before(waitCount) {
		time.Sleep(5 * time.Millisecond)
	}
	m.stop()
	stopped := waitStatus(t, sink, 2*time.Second, func(f map[string]any) bool { return f["state"] == "stopped" && f["error"] == "" })
	if stopped["running"] != false {
		t.Fatalf("stop-while-starting status wrong: %v", stopped)
	}
	// 被取消的启动 goroutine 自己 Close，不会改回 error/再发事件。
	deadline := time.Now().Add(2 * time.Second)
	for factory.last().closeCount.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if factory.last().closeCount.Load() == 0 {
		t.Fatal("in-flight node was not closed after stop")
	}
	// 停止后状态仍是 stopped（没有被迟到的启动结果覆盖）。
	m.queryStatus()
	ev := waitStatus(t, sink, time.Second, func(f map[string]any) bool { return f["state"] == "stopped" })
	if ev["error"] != "" {
		t.Fatalf("late start result overwrote stopped state: %v", ev)
	}
}
