import { useEffect, useRef } from 'react'
import { BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { init, use as registerEcharts } from 'echarts/core'
import { SVGRenderer } from 'echarts/renderers'

registerEcharts([BarChart, GridComponent, TooltipComponent, SVGRenderer])

export type StudyDay = { date: string; watched_ms: number }

export default function StudyTrendChart({ days }: { days: StudyDay[] }) {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!container.current) return
    const chart = init(container.current, undefined, { renderer: 'svg' })
    const theme = getComputedStyle(document.documentElement)
    const color = (token: string) => theme.getPropertyValue(token).trim()
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    chart.setOption({
      animation: !reducedMotion,
      animationDuration: 500,
      grid: { left: 46, right: 12, top: 18, bottom: 34 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (value: unknown) => `${Number(value).toFixed(1)} 分钟` },
      xAxis: {
        type: 'category', data: days.map(day => day.date.slice(5).replace('-', '/')),
        axisTick: { show: false }, axisLine: { lineStyle: { color: color('--azure-border') } },
        axisLabel: { color: color('--azure-muted'), fontSize: 11 },
      },
      yAxis: {
        type: 'value', min: 0, axisLabel: { color: color('--azure-muted'), fontSize: 10, formatter: '{value} 分' },
        splitLine: { lineStyle: { color: color('--azure-border'), type: 'dashed' } },
      },
      series: [{ type: 'bar', name: '学习时长', barMaxWidth: 48,
        itemStyle: { color: color('--azure-primary'), borderRadius: [7, 7, 0, 0] },
        data: days.map(day => Math.round(day.watched_ms / 6000) / 10),
      }],
    })
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(container.current)
    return () => { observer.disconnect(); chart.dispose() }
  }, [days])

  const total = days.reduce((sum, day) => sum + day.watched_ms, 0)
  return <div className="study-trend-chart" ref={container} role="img" aria-label={`近七天学习时长图，累计 ${Math.round(total / 60000)} 分钟。${days.map(day => `${day.date} ${Math.round(day.watched_ms / 60000)} 分钟`).join('；')}`} />
}
