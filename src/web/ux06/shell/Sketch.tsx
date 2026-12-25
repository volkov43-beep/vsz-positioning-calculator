import { useId } from "react";
import type { TabId } from "../../ux03gData/boundary";
const paths = {
  T01:"M3 10 12 2l9 8v11h-7v-7h-4v7H3Z",
  T02:"M12 5Q7 1 2 4v16q5-3 10 1 5-4 10-1V4Q17 1 12 5v16",
  T03:"M9 5h12M9 12h12M9 19h12M2 5l1 1 3-3M2 12l1 1 3-3M2 19l1 1 3-3",
  T04:"M5 2h10l4 4v16H5ZM14 2v5h5M8 11h8M8 15h8M8 19h4",
  T05:"M2 16 16 2l6 6L8 22ZM6 12l3 3M10 8l3 3M14 4l3 3",
  T06:"M2 4h20v16H2ZM2 9h20M2 14h20M9 9v11M15 9v11",
  T07:"M2 2v19h20M5 15l5-6 4 3 7-8",
};
export function Icon({tab}:{tab:TabId}) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7" fill="none"><path d={paths[tab]}/></svg>;
}
// Static line art of the carriage from the approved design. No sample readings or plans.
export function Sketch() {
  const grid = useId(), ticks = useId();
  return <svg className="s6-sketch" viewBox="0 0 390 176" role="img" aria-label="Схема перемещения каретки по оси X">
    <defs><pattern width="10" height="10" patternUnits="userSpaceOnUse" id={ticks}><path d="M1 0v5" stroke="#82909d"/></pattern>
      <pattern width="18" height="18" patternUnits="userSpaceOnUse" id={grid}><path d="M18 0H0v18" stroke="#e8ebef" fill="none"/></pattern></defs>
    <rect width="390" height="176" rx="8" fill={"url(#"+grid+")"}/>
    <g stroke="#647282" fill="#fff" strokeLinejoin="round" strokeWidth="1.3">
      <path d="M24 107h302l39-29H63Z" fill="#edf0f3"/><path d="M24 107v20h302v-20Z"/><path d="M326 127l39-29V78l-39 29Z" fill="#cbd2d9"/>
      <path d="M54 79l9-7h302l-9 7ZM54 79v7h302v-7ZM356 86l9-7v-7l-9 7ZM32 96l9-7h302l-9 7ZM32 96v8h302v-8ZM334 104l9-7v-8l-9 7Z"/>
      <path d="M146 80h96l49-36h-96Z" fill="#f4f6f8"/><path d="M146 80v15h96V80Z"/><path d="M242 95l49-36V44l-49 36Z" fill="#dbe1e6"/>
      <path d="M157 80l49-36m-28 36 49-36m-28 36 49-36m-28 36 49-36" strokeWidth="3"/>
      <path stroke="#c9281d" strokeWidth="1.8" d="M46 51h113M46 51l7-4m-7 4 7 4m106-4-7-4m7 4-7 4M46 54v31m113-31v21M195 94v33" fill="none"/>
      <path d="M195 108l-5-9h10Z" fill="#c9281d" stroke="none"/>
    </g><text x="97" y="42" fill="#c9281d" fontWeight="700">X</text>
    <rect x="25" y="110" width="300" height="6" fill={"url(#"+ticks+")"}/>
    <g fill="#c9281d">{[46,96,146,195,246,296].map(x => <circle key={x} cx={x} cy="140" r="3.6"/>)}</g>
    <path d="M46 140h250" stroke="#c9281d"/>
  </svg>;
}
