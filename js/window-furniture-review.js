// Geometry checks for drawing review and the editor. Coordinates and elevations are in mm.
(() => {
  'use strict';
  const finite=Number.isFinite;
  const point=p=>Array.isArray(p) && finite(p[0]) && finite(p[1]);
  const cabinets=new Set(['wardrobe','bookshelf','cabinet','shoecab','counter','tvstand','ovencol','vanity','nightstand']);
  const known=source=>['drawing','user','spec'].includes(source);
  const source=(value,fallback='unknown')=>['drawing','user','spec','ai'].includes(value) ? value : fallback;
  const sourceLabels={drawing:'图纸',user:'手工',spec:'规格',ai:'估算',default:'模型默认',unknown:'待核'};
  const sourceLabelsEn={drawing:'drawing',user:'user',spec:'specification',ai:'estimated',default:'model default',unknown:'unconfirmed'};
  const bounds=points=>points.reduce(([l,t,r,b],[x,y])=>[Math.min(l,x),Math.min(t,y),Math.max(r,x),Math.max(b,y)],
    [Infinity,Infinity,-Infinity,-Infinity]);
  const adjacent=(a,b,pad=0)=>a[0]<=b[2]+pad && a[2]>=b[0]-pad && a[1]<=b[3]+pad && a[3]>=b[1]-pad;
  const nearGlass=180; // Measured inward from the glazing band's room-side edge.
  const isBay=r=>r.bay || r.counted===false && /[飘飄凸]窗|窗[台臺]|^bay$|\bbay[- ]window\b|\bwindow[- ](?:seat|sill)\b/i.test(r.name);

  function windowRun(win){
    let pts, thickness;
    if (Array.isArray(win) && win[4] && typeof win[4]==='object'){
      const {cx,cy,radius,start,sweep,thickness}=win[4];
      if (![cx,cy,radius,start,sweep,thickness].every(finite)) return null;
      const at=a=>[cx+radius*Math.cos(a),cy+radius*Math.sin(a)];
      return windowRun({from:at(start),to:at(start+sweep),sweep:sweep*180/Math.PI,thickness});
    }
    if (Array.isArray(win) && win.length>=4 && win.slice(0,4).every(finite)){
      const [x0,y0,x1,y1]=win;
      const hz=Math.abs(x1-x0)>=Math.abs(y1-y0);
      thickness=Math.abs(hz ? y1-y0 : x1-x0);
      pts=hz ? [[x0,(y0+y1)/2],[x1,(y0+y1)/2]] : [[(x0+x1)/2,y0],[(x0+x1)/2,y1]];
    } else if (point(win?.from) && point(win.to) && finite(win.sweep) && Math.abs(win.sweep)<=180 && Math.abs(win.sweep)>=.5){
      thickness=win.thickness;
      pts=globalThis.CeilingModel.edgePoints({poly:[win.from,win.to],arcs:[{edge:0,sweep:win.sweep}]},0);
    } else return null;
    if (!finite(thickness) || thickness<=0) return null;
    let length=0;
    const segments=[];
    for (let i=1;i<pts.length;i++){
      const [x,y]=pts[i-1], dx=pts[i][0]-x, dy=pts[i][1]-y, len=Math.hypot(dx,dy);
      if (!len) continue;
      segments.push({x,y,ux:dx/len,uy:dy/len,len,start:length});
      length+=len;
    }
    return length ? {length,segments,half:thickness/2,bounds:bounds(pts)} : null;
  }

  function bayFacade(room,rooms){
    const model=globalThis.CeilingModel, def=room.def, opening=def.bay?.openingEdges;
    const sides=[];
    for (let i=0;i<(def.vertices || def.poly).length;i++){
      if (opening?.includes(i)) continue;
      const pts=model.edgePoints(def,i);
      for (let j=1;j<pts.length;j++){
        const [x,y]=pts[j-1], dx=pts[j][0]-x,dy=pts[j][1]-y, len=Math.hypot(dx,dy);
        if (len) sides.push({x,y,ux:dx/len,uy:dy/len,len});
      }
    }
    // Older bays have no explicit mouth. On a shared boundary the adjoining room
    // occupies the other side of the same segment; it is not exterior glazing.
    const neighbours=opening?.length ? [] : rooms.filter(r=>r!==room && !isBay(r.def) &&
      (!def.bay?.roomId || def.bay.roomId===r.def.id) && adjacent(room.bounds,r.bounds,20));
    return {room,sides,neighbours};
  }

  function associatedBay(win,bays){
    const model=globalThis.CeilingModel, tolerance=win.half+20;
    const samples=[.2,.5,.8].map(t=>{
      const d=win.length*t, s=win.segments.find(s=>s.start+s.len>=d);
      return [s.x+(d-s.start)*s.ux,s.y+(d-s.start)*s.uy];
    });
    const candidates=[];
    for (const {room,sides,neighbours} of bays){
      if (!adjacent(room.bounds,win.bounds,tolerance)) continue;
      const distances=samples.map(([cx,cy])=>{
        let nearest=Infinity;
        for (const {x,y,ux,uy,len} of sides){
          const along=Math.min(len,Math.max(0,(cx-x)*ux+(cy-y)*uy));
          const px=x+along*ux,py=y+along*uy,distance=Math.hypot(cx-px,cy-py);
          if (distance>tolerance || distance>=nearest) continue;
          if (neighbours.some(n=>[-21,21].some(step=>model.pointIn(n.outline,[px-uy*step,py+ux*step])))) continue;
          nearest=distance;
        }
        return nearest;
      });
      const distance=Math.max(...distances);
      if (distance<=tolerance) candidates.push({room,distance});
    }
    candidates.sort((a,b)=>a.distance-b.distance);
    if (candidates[1] && candidates[1].distance-candidates[0].distance<1) return null;
    return candidates[0]?.room.def ?? null;
  }

  function footprint(f){
    const r=(f.rot ?? 0)*Math.PI/180, c=Math.cos(r), s=Math.sin(r);
    return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>{
      const x=u*f.w/2, y=v*f.d/2;
      return [f.cx+x*c-y*s,f.cy+x*s+y*c];
    });
  }

  // Clip the oriented footprint against the finite strip along the interior face.
  // Projecting the whole cabinet's bounding box would incorrectly include its far corners.
  function clipDepth(poly,limit,sign){
    const result=[];
    for (let i=0;i<poly.length;i++){
      const a=poly[i], b=poly[(i+1)%poly.length];
      const aInside=(a[1]-limit)*sign>=0, bInside=(b[1]-limit)*sign>=0;
      if (aInside) result.push(a);
      if (aInside!==bInside) result.push([a[0]+(b[0]-a[0])*(limit-a[1])/(b[1]-a[1]),limit]);
    }
    return result;
  }

  function coveredLength(win,f,corners,room){
    let longest=0, runStart=0, previousEnd=-Infinity;
    for (const {x,y,ux,uy,len,start} of win.segments){
      const n=-(f.cx-x)*uy+(f.cy-y)*ux, side=Math.sign(n);
      if (!side) continue;
      const poly=corners.map(([cx,cy])=>[(cx-x)*ux+(cy-y)*uy,side*(-(cx-x)*uy+(cy-y)*ux)]);
      const cut=clipDepth(clipDepth(poly,Math.max(0,win.half-15),1),win.half+nearGlass,-1);
      if (!cut.length) continue;
      const left=Math.max(0,Math.min(...cut.map(p=>p[0]))), right=Math.min(len,Math.max(...cut.map(p=>p[0])));
      if (right-left<1e-5) continue;
      const station=(left+right)/2, offset=side*(win.half+30);
      const inside=[x+station*ux-offset*uy, y+station*uy+offset*ux];
      if (!globalThis.CeilingModel.pointIn(room.outline,inside)) continue;
      if (start+left>previousEnd+1) runStart=start+left;
      previousEnd=start+right;
      longest=Math.max(longest,previousEnd-runStart);
    }
    return longest;
  }

  function inspect(plan, furniture){
    if (!Array.isArray(plan?.wins) || !Array.isArray(plan.rooms) || !Array.isArray(furniture)) return [];
    const model=globalThis.CeilingModel, heightModel=globalThis.InteriorFurnitureHeight;
    const rooms=plan.rooms.filter(r=>r && r.outdoor!==true && Array.isArray(r.poly) && r.poly.length>=3 &&
      r.poly.every(point) && !(r.counted===false && !r.bay && /露[台臺]|庭院|花[园園]|天井|室外|\b(?:terrace|garden|courtyard|patio)\b/i.test(r.name)))
      .map(def=>{ const outline=model.outline(def); return {def,outline,bounds:bounds(outline)}; });
    const windows=plan.wins.map(windowRun);
    const bays=rooms.filter(room=>isBay(room.def)).map(room=>bayFacade(room,rooms));
    const issues=[];
    for (const [index,f] of furniture.entries()){
      if (!f || ![f.cx,f.cy,f.w,f.d,f.rot ?? 0].every(finite) || f.w<=0 || f.d<=0) continue;
      if (!cabinets.has(f.type) && !(f.type==='component' && /柜|櫃|cupboard|cabinet|wardrobe|bookcase/i.test(f.name))) continue;
      const defaults=heightModel.defaults(f), height=finite(f.bodyHeight) ? f.bodyHeight : defaults.height;
      // Only a resolved world base is meaningful for a mounted object; avoid assuming floor level.
      const base=finite(f.baseElevation) ? f.baseElevation : f.placement ? null : defaults.base;
      const top=finite(base) && finite(height) ? base+height : null;
      const corners=footprint(f), box=bounds(corners);
      const indoor=rooms.filter(room=>adjacent(room.bounds,[f.cx,f.cy,f.cx,f.cy]) && model.pointIn(room.outline,[f.cx,f.cy]));
      if (!indoor.length) continue;
      for (const [i,win] of windows.entries()){
        if (!win || !adjacent(box,win.bounds,win.half+nearGlass)) continue;
        // Require a continuous, appreciable length; a jamb touch or a corner grazing the glass is insufficient.
        const minimum=Math.max(180,Math.min(350,win.length*.25));
        const hit=indoor.map(room=>({room,length:coveredLength(win,f,corners,room)}))
          .filter(({length})=>length>=minimum).sort((a,b)=>b.length-a.length)[0];
        if (!hit) continue;
        const room=hit.room.def, windowId='win'+i, saved=plan.windowHeights?.[windowId];
        if (win.bay===undefined) win.bay=bays.length ? associatedBay(win,bays) : null;
        const bay=win.bay;
        const sill=bay ? bay.bay?.sillHeight ?? 450 : finite(saved?.sill) ? saved.sill : null;
        const head=finite(saved?.head) ? saved.head : null;
        if (finite(top) && finite(sill) && top<=sill+50 || finite(base) && finite(head) && base>=head-50) continue;
        const sources={
          sill:bay ? (finite(bay.bay?.sillHeight) ? source(bay.bay.sillSource,'ai') : 'default') : finite(sill) ? source(saved.sillSource) : 'unknown',
          head:finite(head) ? source(saved.headSource) : 'unknown',
          base:finite(f.baseElevation) ? source(f.baseSource) : f.placement ? 'unknown' : 'default',
          height:finite(f.bodyHeight) ? source(f.heightSource) : 'default',
        };
        const overlap=[sill,head,base,top].every(finite) ? Math.min(top,head)-Math.max(base,sill) : null;
        if (overlap!==null && overlap<100) continue;
        // Without window elevations, only a model extending prominently up from the occupied room is informative.
        if (overlap===null && !known(sources.sill) && ((top ?? height)<1500 || finite(base) && base>=2400)) continue;
        if ((top ?? height)<1500 && !known(sources.sill)) continue;
        const certainty=Object.values(sources).every(known) ? 'documented' : 'estimated';
        const horizontalOverlapMm=Math.round(hit.length), verticalOverlapMm=overlap===null ? null : Math.round(overlap);
        const level=(value,label)=>finite(value) ? Math.round(value)+' mm（'+sourceLabels[label]+'）' : '未标';
        const where=(room.name || room.id || '室内')+' · '+(f.name || f.type)+' / 窗 '+(i+1);
        const whereEn=(room.name || room.id || 'Room')+' · '+(f.name || f.type)+' / Window '+(i+1);
        const levels=[[sources.sill,'窗台','window sill'],[sources.head,'窗顶','window head'],
          [sources.base,'柜底','cabinet base'],[sources.height,'柜高','cabinet height']];
        const missing=levels.filter(([provenance])=>!known(provenance));
        const overlapText=verticalOverlapMm===null ? '立面遮挡待核' :
          '立面重叠 '+verticalOverlapMm+' mm（'+(certainty==='estimated' ? '估算' : '按已确认标高')+'）';
        const verify=missing.length ? '请复尺'+missing.map(entry=>entry[1]).join('、')+'。' : '请核对柜体落位与玻璃遮挡。';
        const detail='沿窗约 '+horizontalOverlapMm+' mm，'+overlapText+'。柜底 '+level(base,sources.base)+'、柜高 '+level(height,sources.height)+
          '，窗台 '+level(sill,sources.sill)+'、窗顶 '+level(head,sources.head)+'。'+verify;
        const levelEn=(v,s)=>finite(v) ? Math.round(v)+' mm ('+sourceLabelsEn[s]+')' : 'unspecified';
        const overlapEn=verticalOverlapMm===null ? 'Vertical clearance needs verification.' :
          'Vertical overlap is '+verticalOverlapMm+' mm ('+(certainty==='estimated' ? 'estimated' : 'documented elevations')+').';
        const verifyEn=missing.length ? 'Verify the '+missing.map(entry=>entry[2]).join(', ')+'.' :
          'Check the cabinet position and obstruction against the drawing.';
        const detailEn='The cabinet runs along '+horizontalOverlapMm+' mm of glazing. '+overlapEn+' Cabinet base '+levelEn(base,sources.base)+
          ', body height '+levelEn(height,sources.height)+', window sill '+levelEn(sill,sources.sill)+', head '+levelEn(head,sources.head)+'. '+verifyEn;
        issues.push({kind:'possible-window-obstruction',certainty,windowIndex:i,windowId,furnitureIndex:index,
          furnitureId:typeof f.id==='string' ? f.id : null,roomId:room.id,where,detail,whereEn,detailEn,horizontalOverlapMm,verticalOverlapMm,sill,head,base,top,sources});
      }
    }
    return issues;
  }
  // windowRun 供窗帘按窗洞取沿窗中心线复用（直窗、弧窗）。
  const api={inspect,windowRun};
  globalThis.InteriorWindowFurnitureReview=api;
  if (globalThis.App) globalThis.App.windowFurnitureReview=api;
})();
