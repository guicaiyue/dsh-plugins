export function Card({ percent }: { percent: number }) {
  return (
    <div style={{ color: '#fff', fontSize: 13 }}>
      <span style={{ width: '13px', lineHeight: 1.5, display: 'flex' }} />
      <i style={{ width: `${percent}%` }} />
      <b style={{ padding: 0, marginTop: 0 }} />
    </div>
  )
}
