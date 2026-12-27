// Fixture: business self-made controls and component classes.
export function Form() {
  return (
    <form>
      <button type="submit">保存</button>
      <button className="demopage-btn">取消</button>
      <input value="" onChange={() => {}} />
      <select>
        <option>a</option>
      </select>
      <textarea />
      <div role="dialog" aria-label="弹框" />
      <section className="demopage-card">卡片</section>
      <div className="ds-btn demopage-extra" />
    </form>
  )
}
