/* Furniture front elevation. Model coordinates and dimensions are in millimetres. */
(() => {
  'use strict';
  const App=globalThis.App;
  const {tr,esc,nm}=App.core;
  const finite=Number.isFinite;
  const number=n=>String(Number(n.toFixed(1)));
  const radians=a=>(a || 0)*Math.PI/180;
  const contains=(room,point)=>App.ceilingModel.pointIn(room.poly,point);
  const isOutdoor=room=>App.windowHeight.outdoors(room);

  function supportOf(f){
    const p=f.placement;
    if (p?.kind==='surface') return p.surface==='bay' ? App.plan.roomDef(p.hostId) : App.store.getF(p.hostId);
    if (f.type!=='tv') return null;
    return App.store.state.furniture.filter(item=>item.type==='tvstand' && App.placement.overlaps(f,item))
      .sort((a,b)=>App.placement.elevation(b).top-App.placement.elevation(a).top)[0];
  }
  function roomFor(f){
    const rooms=App.store.ROOMS;
    const find=(x,y)=>rooms.find(room=>!isOutdoor(room) && contains(room,[x,y])) ||
      rooms.find(room=>contains(room,[x,y]));
    if (f.placement?.kind==='surface' && f.placement.surface==='bay'){
      const bay=App.plan.roomDef(f.placement.hostId);
      if (bay && contains(bay,[f.cx,f.cy])) return bay;
    }
    const room=find(f.cx,f.cy);
    if (room) return room;
    if (f.placement?.kind==='wall'){
      const angle=radians(f.rot), offset=f.d/2+10;
      return find(f.cx-Math.sin(angle)*offset,f.cy+Math.cos(angle)*offset);
    }
    if (f.placement?.kind==='surface'){
      const host=supportOf(f);
      return host?.poly ? host : host && find(host.cx,host.cy);
    }
    return null;
  }
  function measure(f){
    const model=App.ceilingModel, fixtures=App.ceilingFurniture;
    const ceiling=App.store.ui.ceilingPreview || App.store.state.ceiling;
    const mounted=fixtures.is(f);
    const placed=mounted && fixtures.place(f,ceiling,App.store.ROOMS);
    const room=mounted ? placed && App.plan.roomDef(placed.ceiling.roomId) : roomFor(f);
    const roomCeiling=room && !isOutdoor(room) ? model.baseHeight(ceiling,room.id) : null;
    let finishedCeiling=null, fixture=null;
    if (room){
      fixture=mounted ? fixtures.toFixture(placed) : {x:f.cx,y:f.cy};
      const covered=roomCeiling!==null || model.shapes(ceiling,room).some(zone=>
        model.pointIn(zone.poly,[f.cx,f.cy]) && !zone.holes.some(hole=>model.pointIn(hole,[f.cx,f.cy],false)));
      if (covered) finishedCeiling=model.fixtureHeight(ceiling,room,fixture);
    }
    const context={width:f.w,roomId:room?.id || null,roomCeiling,finishedCeiling};
    if (!mounted) return {...context,...App.placement.elevation(f)};
    if (finishedCeiling===null) return {...context,base:null,top:null,height:null};
    const bounds=fixtures.fixtureVerticalBounds(fixture,finishedCeiling);
    return {...context,...bounds,height:bounds.top-bounds.base};
  }

  function supportProjection(f,host){
    if (!host) return null;
    const angle=radians(f.rot), project=(x,y)=>(x-f.cx)*Math.cos(angle)+(y-f.cy)*Math.sin(angle);
    if (host.poly){
      const xs=host.poly.map(([x,y])=>project(x,y));
      return {id:host.id,name:App.store.state.rooms[host.id]?.name || host.name,
        left:Math.min(...xs),right:Math.max(...xs),base:0,top:App.windowHeight.bayValues(host).sillHeight};
    }
    const a=radians(host.rot)-angle, center=project(host.cx,host.cy);
    const half=(Math.abs(Math.cos(a))*host.w+Math.abs(Math.sin(a))*host.d)/2;
    return {id:host.id,name:host.name,left:center-half,right:center+half,...App.placement.elevation(host)};
  }

  function componentParts(f,m){
    const datum=App.furnitureHeight.defaults(f);
    return (f.parts || []).map(p=>{
      const a=radians(p.rot), w=p.w*f.w, d=p.d*f.d;
      const half=(p.shape==='cylinder' ? Math.hypot(w*Math.cos(a),d*Math.sin(a)) :
        Math.abs(w*Math.cos(a))+Math.abs(d*Math.sin(a)))/2;
      const base=m.base+(p.y-datum.base)*m.height/datum.height;
      return {left:p.x*f.w-half,right:p.x*f.w+half,base,top:base+p.h*m.height/datum.height,z:p.z,color:p.color || f.color};
    }).sort((a,b)=>a.z-b.z);
  }

  // Every silhouette, dimension and datum uses the same scale on both axes.
  function render(f){
    const m=measure(f), name=nm(f.name);
    const heading=tr('正面图','Front elevation');
    const start='<figure id="furnitureElevation" style="margin:14px 0 4px;padding:10px;border:1px solid var(--line);border-radius:8px;background:#fcfaf7">';
    if (!finite(m.base)) return start+'<figcaption>'+esc(name)+' · '+tr('安装面待确认','Mounting surface unconfirmed')+'</figcaption></figure>';

    const host=supportProjection(f,supportOf(f)), parts=f.type==='component' ? componentParts(f,m) : [];
    const left=Math.min(-f.w/2,host?.left ?? Infinity,...parts.map(p=>p.left));
    const right=Math.max(f.w/2,host?.right ?? -Infinity,...parts.map(p=>p.right));
    const low=Math.min(0,m.base,host?.base ?? 0), high=Math.max(0,m.top,host?.top ?? 0,m.roomCeiling ?? 0,m.finishedCeiling ?? 0);
    const plotLeft=6, plotRight=186, plotBottom=170, plotTop=20;
    const scale=Math.min((plotRight-plotLeft-12)/Math.max(1,right-left),(plotBottom-plotTop)/Math.max(1,high-low));
    const x=n=>(plotLeft+plotRight)/2+(n-(left+right)/2)*scale;
    const y=n=>plotBottom-(n-low)*scale;
    const path=(d,stroke,dash='')=>'<path d="'+d+'" fill="none" stroke="'+stroke+'"'+(dash?' stroke-dasharray="'+dash+'"':'')+'/>';
    const rule=(x1,y1,x2,y2,color,dash)=>path('M'+x1+' '+y1+'L'+x2+' '+y2,color,dash);
    const rect=(l,b,r,t,color,extra='')=>'<rect x="'+x(l)+'" y="'+y(t)+'" width="'+((r-l)*scale)+'" height="'+((t-b)*scale)+'" fill="'+esc(color)+'" '+extra+'/>';
    const annotations=[];
    function level(kind,label,z,color,dash){
      annotations.push({at:y(z),from:plotRight,label:label+' '+number(z),color});
      return '<g data-level="'+kind+'" data-z="'+z+'">'+rule(plotLeft,y(z),plotRight,y(z),color,dash)+'</g>';
    }
    let drawing=level('floor',tr('地面','Floor'),0,'#877d71','');
    if (m.roomCeiling!==null) drawing+=level('ceiling',tr('原顶','Ceiling'),m.roomCeiling,'#7f8684','4 3');
    if (m.finishedCeiling!==null && m.finishedCeiling!==m.roomCeiling)
      drawing+=level('finish',tr('吊顶完成面','Soffit'),m.finishedCeiling,'#548078','3 2');

    if (host){
      const hostName=nm(host.name);
      drawing+='<g data-elevation-item="'+esc(host.id)+'" stroke="#a6937d"><title>'+esc(hostName)+'</title>'+
        rect(host.left,host.base,host.right,host.top,'#e2d7c7')+'</g>';
      annotations.push({at:y((host.base+host.top)/2),from:x(host.right),label:hostName,color:'#7f6950'});
    }
    const bodyBottom=f.type==='tv' ? m.top-m.height : m.base;
    const color=f.color || '#c6b39b', half=f.w/2;
    const body=(u,v,r,t,fill=color,extra='')=>rect((u-.5)*f.w,m.base+v*(m.top-m.base),
      (r-.5)*f.w,m.base+t*(m.top-m.base),fill,extra);
    let shape;
    if (parts.length) shape=parts.map(p=>rect(p.left,p.base,p.right,p.top,p.color)).join('');
    else if (f.type==='tv'){
      const foot=App.furnitureHeight.standFootprint(f);
      shape=bodyBottom>m.base ? rect(-foot.w/2,m.base,foot.w/2,m.base+(bodyBottom-m.base)*.15,'#596060')+
        rect(-f.w*.035,m.base,f.w*.035,bodyBottom,'#596060') : '';
      shape+=rect(-half,bodyBottom,half,m.top,'#4d6064');
    } else if (f.type==='pendant'){
      const shadeTop=m.mount-(m.hang ?? 0);
      shape=rule(x(0),y(m.mount),x(0),y(shadeTop),'#655d54')+
        '<path d="M'+x(-half*.33)+' '+y(shadeTop)+'H'+x(half*.33)+'L'+x(half)+' '+y(m.base)+'H'+x(-half)+'Z" fill="'+esc(color)+'"/>';
    } else if (finite(m.mount)){
      shape=rect(-half,m.base,half,Math.min(m.top,m.mount),color);
      if (m.top>m.mount) shape+=rect(-half*.8,m.mount,half*.8,m.top,'#e2e0da','stroke-dasharray="3 2"');
    } else if (['desk','table','roundtable','coffeetable','sidetable','island'].includes(f.type)){
      shape=body(.08,0,.15,.9)+body(.85,0,.92,.9)+body(0,.9,1,1);
    } else if (['sofa','cornersofa','armchair','chair','officechair','bed'].includes(f.type)){
      shape=body(.09,0,.16,.26)+body(.84,0,.91,.26)+body(.04,.37,.96,1)+body(0,.18,1,.48);
    } else shape=body(0,0,1,1);
    drawing+='<g data-elevation-item="'+esc(f.id)+'" data-width="'+f.w+'" data-base="'+m.base+'" data-top="'+m.top+
      '" stroke="#695b4f" stroke-width=".9" stroke-linejoin="round"><title>'+esc(name)+'</title>'+shape+'</g>';
    const above=y(m.top)-6, nameWidth=2*Math.min(x(0)-plotLeft,plotRight-x(0))-4;
    const aboveFits=above>=13 && nameWidth>=36 && annotations.every(a=>Math.abs(above-4-a.at)>8);
    const heightLabel=tr('高 ','H ')+number(m.height);
    if (aboveFits) drawing+='<text data-object-name="'+esc(f.id)+'" x="'+x(0)+'" y="'+above+'" text-anchor="middle" font-size="12" font-weight="600" fill="#65452e" stroke="#fcfaf7" stroke-width="3" paint-order="stroke"><title>'+
      esc(name)+'</title>'+esc(shortLabel(name,nameWidth))+'</text>';
    annotations.push({at:y((bodyBottom+m.top)/2),from:x(half),label:aboveFits ? heightLabel : name,
      value:aboveFits ? '' : heightLabel,color:'#73492f'});

    // Separate close labels vertically, while each leader still meets its exact datum.
    annotations.sort((a,b)=>a.at-b.at);
    let bottom=3;
    for (const a of annotations){
      a.height=a.value ? 26 : 14;
      a.labelY=Math.max(a.at-a.height/2,bottom);
      bottom=a.labelY+a.height+3;
    }
    let limit=plotBottom+9;
    for (let i=annotations.length-1;i>=0;i--){
      const a=annotations[i]; a.labelY=Math.min(a.labelY,limit-a.height); limit=a.labelY-3;
    }
    function shortLabel(s,room=111){
      let chars='', width=0;
      for(const c of s){width+=c.codePointAt(0)>255?12:7;if(width>room)return chars+'…';chars+=c;}
      return chars;
    }
    for (const a of annotations){
      const to=a.labelY+8;
      drawing+=path('M'+a.from+' '+a.at+'H'+(plotRight+2)+'L'+(plotRight+12)+' '+to+'H'+(plotRight+16),a.color)+
        '<text x="207" y="'+(to+3)+'" font-size="11" fill="'+a.color+'"><title>'+esc(a.label)+'</title>'+esc(shortLabel(a.label))+'</text>';
      if (a.value) drawing+='<text x="207" y="'+(to+15)+'" font-size="10" fill="#625d55">'+esc(a.value)+'</text>';
    }
    const dimY=plotBottom+16;
    drawing+='<g data-measure="width">'+rule(x(-half),dimY,x(half),dimY,'#84715c')+
      rule(x(-half),dimY-3,x(-half),dimY+3,'#84715c')+rule(x(half),dimY-3,x(half),dimY+3,'#84715c')+
      '<text x="'+x(0)+'" y="'+(dimY+13)+'" text-anchor="middle" font-size="10" fill="#685947">'+tr('宽 ','W ')+number(f.w)+'</text></g>'+
      '<text x="318" y="199" text-anchor="end" font-size="10" fill="#817b72">mm</text>';
    let note='';
    if (host && f.type==='tv'){
      const gap=bodyBottom-host.top;
      const relation=f.placement?.kind==='surface' ? tr('台面放置','On surface') :
        f.placement?.kind==='wall' ? tr('壁挂','Wall-mounted') : tr('独立电视','Independent TV');
      note='<div data-clearance="'+gap+'">'+relation+' · '+esc(nm(host.name))+' · '+
        (gap<0 ? tr('与屏幕穿插 ','Screen overlap ') : tr('屏幕下沿距台面 ','Screen to surface '))+number(Math.abs(gap))+' mm</div>';
    }
    const detail=tr('底部离地 ','Bottom ')+number(m.base)+' mm · '+tr('顶部标高 ','Top ')+number(m.top)+' mm';
    return start+'<svg viewBox="0 0 324 206" style="display:block;width:100%;height:auto" role="img" aria-label="'+
      esc(name+' · '+heading)+'"><title>'+esc(name+' · '+heading)+'</title>'+drawing+'</svg>'+
      '<figcaption style="color:var(--muted);font-size:12px;overflow-wrap:anywhere">'+detail+note+'</figcaption></figure>';
  }
  App.furnitureElevation={measure,render};
})();
