// Fixture: JSX inline styles are CSS declarations in another syntax.
export function Row({ percent, label }: { percent: number; label: string }) {
  return (
    <div className="row" style={{ marginTop: 8, color: '#fff', width: `${percent}%` }}>
      <span style={{ display: 'flex', gap: 6 }}>{label}</span>
    </div>
  )
}
