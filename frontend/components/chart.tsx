'use client';
import {useEffect,useRef} from 'react';
import {init,use as registerComponents} from 'echarts/core';
import {LineChart} from 'echarts/charts';
import {AriaComponent,GridComponent,LegendComponent,TooltipComponent} from 'echarts/components';
import {CanvasRenderer} from 'echarts/renderers';

registerComponents([LineChart,AriaComponent,GridComponent,LegendComponent,TooltipComponent,CanvasRenderer]);

export type Series = {name:string;values:(number|null)[];tone:'amber'|'green'|'red'|'blue'|'muted';points?:boolean;markLast?:boolean};
export function Chart({title,unit,hours,series,description,labelInterval,animate=true}: {
  title:string;unit:string;hours:string[];series:Series[];description?:string;labelInterval?:number;animate?:boolean;
}) {
  const node = useRef<HTMLDivElement>(null);
  const instance = useRef<ReturnType<typeof init> | null>(null);
  const hasData = hours.length > 0;

  useEffect(()=>{
    const element = node.current;
    if(!element || !hasData) return;
    const chart = init(element);
    instance.current = chart;
    const observer = new ResizeObserver(()=>chart.resize());
    observer.observe(element);
    return ()=>{
      observer.disconnect();
      chart.dispose();
      instance.current = null;
    };
  },[hasData]);

  useEffect(()=>{
    const chart = instance.current;
    const element = node.current;
    if(!chart || !element) return;
    const styles = getComputedStyle(element);
    const token = (name:string) => styles.getPropertyValue('--' + name).trim();
    chart.setOption({
      animation:animate && !matchMedia('(prefers-reduced-motion: reduce)').matches,
      aria:{enabled:true,label:{description:[title,unit,description].filter(Boolean).join('. ')}},
      textStyle:{fontFamily:styles.fontFamily},
      color:series.map(line=>token(line.tone)),
      grid:{left:56,right:20,top:series.length>1?56:32,bottom:32},
      tooltip:{trigger:'axis',confine:true,backgroundColor:token('surface'),borderColor:token('border'),textStyle:{color:token('ink')},valueFormatter:(value:unknown)=>typeof value==='number'?value.toLocaleString('tr-TR')+' '+unit:'—'},
      legend:{show:series.length>1,textStyle:{color:token('muted')},top:0,type:'scroll'},
      xAxis:{type:'category',boundaryGap:false,data:hours,axisTick:{show:false},axisLabel:{color:token('muted'),hideOverlap:true,interval:labelInterval},axisLine:{lineStyle:{color:token('border')}}},
      yAxis:{type:'value',name:unit,nameTextStyle:{color:token('muted')},axisLabel:{color:token('muted'),formatter:(value:number)=>value.toLocaleString('tr-TR')},splitLine:{lineStyle:{color:token('border'),type:'solid'}}},
      series:series.map((line,index)=>{
        const last = line.markLast ? line.values.findLastIndex(value=>value !== null) : -1;
        return {
          name:line.name,type:'line',data:line.values,connectNulls:false,
          showSymbol:!!line.points || last >= 0,
          showAllSymbol:last >= 0,
          symbolSize:line.points ? 8 : (_value:unknown, params:{dataIndex:number})=>params.dataIndex === last ? 7 : 0,
          lineStyle:{width:line.points?0:2,type:line.tone==='muted'?'dotted':index?'dashed':'solid'},
          areaStyle:index===0?{opacity:.05}:undefined,
        };
      }),
    }, {replaceMerge:['series']});
  },[animate,description,hours,labelInterval,series,title,unit]);
  return <section className="panel chart-panel"><header className="chart-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div><span className="unit-label">{unit}</span></header>{hours.length?<div ref={node} className="chart" role="img" aria-label={title+' ('+unit+')'}/>:<p className="muted">Grafik için kayıt bulunamadı.</p>}</section>;
}
