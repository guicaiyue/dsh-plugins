const CSS = `
.tw-noise::after { content: "w-[320px]"; }
`

export function Panel() {
  return (
    <div className="w-[320px] text-[13px]">
      <span className="bg-[#fff] rounded-[10px]" />
      <i className="dap-btn--sm" />
    </div>
  )
}
