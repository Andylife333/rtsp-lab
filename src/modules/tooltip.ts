import type { UserModule } from '~/types'

const TOOLTIP_SELECTOR = '[data-tooltip]'

let tooltipEl: HTMLDivElement | null = null
let activeTarget: HTMLElement | null = null

function ensureTooltip() {
  if (tooltipEl)
    return tooltipEl
  const el = document.createElement('div')
  el.setAttribute('role', 'tooltip')
  el.style.cssText = [
    'position: fixed',
    'z-index: 100',
    'display: none',
    'pointer-events: none',
    'max-width: min(90vw, 420px)',
    'padding: 4px 8px',
    'background: rgba(17, 24, 39, 0.95)',
    'color: #fff',
    'font-size: 11px',
    'line-height: 16px',
    'text-align: left',
    'white-space: pre-line',
    'overflow-wrap: anywhere',
    'box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)',
  ].join(';')
  document.body.appendChild(el)
  tooltipEl = el
  return el
}

function hide() {
  activeTarget = null
  if (tooltipEl)
    tooltipEl.style.display = 'none'
}

function positionTooltip(target: HTMLElement) {
  if (!tooltipEl)
    return
  const rect = target.getBoundingClientRect()
  if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
    hide()
    return
  }
  const tipRect = tooltipEl.getBoundingClientRect()
  const gap = 6
  let top = rect.bottom + gap
  if (top + tipRect.height > window.innerHeight - 4) {
    const above = rect.top - gap - tipRect.height
    top = above >= 4 ? above : Math.max(4, Math.min(window.innerHeight - tipRect.height - 4, top))
  }
  let left = rect.left + rect.width / 2 - tipRect.width / 2
  left = Math.max(4, Math.min(window.innerWidth - tipRect.width - 4, left))
  tooltipEl.style.left = `${Math.round(left)}px`
  tooltipEl.style.top = `${Math.round(top)}px`
}

function show(target: HTMLElement) {
  const text = target.getAttribute('data-tooltip')
  if (!text) {
    hide()
    return
  }
  const el = ensureTooltip()
  if (activeTarget === target && el.textContent === text && el.style.display === 'block') {
    positionTooltip(target)
    return
  }
  activeTarget = target
  el.textContent = text
  el.style.display = 'block'
  positionTooltip(target)
}

export const install: UserModule = ({ isClient }) => {
  if (!isClient)
    return

  const findTarget = (node: EventTarget | null) => {
    if (!(node instanceof Element))
      return null
    return node.closest<HTMLElement>(TOOLTIP_SELECTOR)
  }

  document.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch')
      return
    const element = document.elementFromPoint(event.clientX, event.clientY)
    const target = element?.closest<HTMLElement>(TOOLTIP_SELECTOR) ?? null
    if (target)
      show(target)
    else
      hide()
  }, { passive: true })

  document.addEventListener('pointerdown', hide, true)
  document.addEventListener('mouseleave', hide)
  window.addEventListener('blur', hide)

  document.addEventListener('focusin', (event) => {
    const target = findTarget(event.target)
    if (target && target.matches(':focus-visible'))
      show(target)
  })

  document.addEventListener('focusout', (event) => {
    if (activeTarget && event.target === activeTarget)
      hide()
  })

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape')
      hide()
  })

  const reposition = () => {
    if (activeTarget)
      positionTooltip(activeTarget)
  }
  document.addEventListener('scroll', reposition, true)
  window.addEventListener('resize', reposition)
}
