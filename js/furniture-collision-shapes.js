// Occupied parts of the native models in view3d-models.js, in authored millimetres.
(() => {
  'use strict';
  const App = globalThis.App;
  const corners = [[-1,-1],[1,-1],[-1,1],[1,1]];
  const sides = [-1,1];
  const radians = Math.PI / 180;

  // Cover the circular or elliptical outline with narrow rectangular bands.
  function ellipse(add, width, depth, base, top, bands = 12){
    const step = 2 / bands;
    for (let i = 0; i < bands; i++){
      const start = -1 + i * step, end = start + step;
      const nearest = Math.max(0, start, -end);
      add(width * Math.sqrt(1 - nearest ** 2), depth / bands, base, top, 0, (start + end) * depth / 4);
    }
  }

  function pedestal(add, profile){
    for (let i = 1; i < profile.length; i++){
      const [bottomRadius,base] = profile[i-1], [topRadius,top] = profile[i];
      if (base === top) continue;
      const diameter = 2 * Math.max(bottomRadius, topRadius);
      ellipse(add, diameter, diameter, base, top, 6);
    }
  }

  // A few height bands follow the taper, keeping the rest of the leg opening clear.
  function leg(add, [x0,y0,z0], [x1,y1,z1], r0, r1 = r0){
    const dx = x1-x0, dy = y1-y0, dz = z1-z0;
    const margin = Math.max(r0,r1) * Math.hypot(dx,dz) / Math.hypot(dx,dy,dz);
    const bands = margin ? 3 : 1;
    for (let i = 0; i < bands; i++){
      const a = i / bands, b = (i+1) / bands;
      const radius = r0 + (r1-r0) * (r1 >= r0 ? b : a);
      add(Math.abs(dx) / bands + 2*radius, Math.abs(dz) / bands + 2*radius,
        Math.max(0,y0 + a*dy - margin), y0 + b*dy + margin, x0 + (a+b)*dx/2, z0 + (a+b)*dz/2);
    }
  }

  // Back panels tilt around their centres in the renderer.
  function tiltedBox(add, width, height, depth, center, z, angle){
    const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
    const halfHeight = (height*c + depth*s) / 2;
    add(width, depth*c + height*s, center-halfHeight, center+halfHeight, 0, z);
  }

  function boxes(f, elevation){
    if (f.modelId) return null;
    const {w,d,cx,cy,rot = 0} = f;
    const datum = App.furnitureHeight.defaults(f);
    const heightScale = elevation.height / datum.height;
    const c = Math.cos(rot*radians), s = Math.sin(rot*radians), back = -d/2;
    const parts = [];
    const add = (width, depth, base, top, x = 0, z = 0, turn = 0) => {
      parts.push({cx:cx+x*c-z*s, cy:cy+x*s+z*c, w:width, d:depth, rot:rot+turn,
        base:elevation.base+(base-datum.base)*heightScale, top:elevation.base+(top-datum.base)*heightScale});
    };

    switch (f.type){
      case 'cornersofa': {
        const returnWidth = Math.min(950,d*.56,w*.4);
        const returnSide = f.handedness==='right' ? 1 : -1;
        add(w,returnWidth,0,datum.height,0,back+returnWidth/2);
        add(returnWidth,d-returnWidth,0,datum.height,returnSide*(w-returnWidth)/2,returnWidth/2);
        break;
      }
      case 'table':
        if (Math.min(w,d) <= 220) return null;
        add(w,d,715,750);
        add(w-220,d-220,645,715);
        for (const [x,z] of corners) leg(add, [x*(w/2-80),0,z*(d/2-80)], [x*(w/2-100),715,z*(d/2-100)],16,26);
        break;
      case 'roundtable': {
        const radius = Math.min(250,w*.3,d*.3);
        ellipse(add,w,d,715,750);
        pedestal(add,[[radius,0],[radius,15],[radius*.8,35],[60,120],[45,350],[50,600],[120,690],[180,715]]);
        break;
      }
      case 'desk':
        if (w < 520 || d <= 120) return null;
        add(w,d,720,745);
        for (const side of sides){
          const x = side*(w/2-60);
          add(30,30,0,720,x,d/2-60);
          add(30,30,0,720,x,back+60);
          add(30,d-100,0,30,x);
          add(30,d-100,690,720,x);
        }
        add(w-120,15,660,700,0,back+60);
        add(400,d-120,630,720,w/2-320);
        add(160,33,670,680,w/2-320,d/2-43.5);
        break;
      case 'coffeetable':
      case 'sidetable': {
        const radius = Math.min(w,d)/2;
        if (f.topShape || f.height !== undefined){
          const height = App.geom.tableHeight(f), underside = height-Math.min(35,height/5);
          if (App.geom.tableTopShape(f)==='rect'){
            add(w,d,underside,height);
            const inset = Math.min(75,w/5,d/5), r = Math.min(24,w/12,d/12);
            for (const [x,z] of corners) leg(add,[x*(w/2-inset),0,z*(d/2-inset)],[x*(w/2-inset),underside,z*(d/2-inset)],r*.7,r);
          } else {
            ellipse(add,w,d,underside,height);
            pedestal(add,[[Math.min(50,radius*.28),0],[Math.min(40,radius*.24),underside]]);
            pedestal(add,[[radius*.36,0],[radius*.32,Math.min(25,height/5)]]);
          }
        } else if (f.type==='coffeetable'){
          if (Math.min(w,d)<=140) return null;
          add(w,d,365,400);
          add(w-120,d-120,120,140);
          for (const [x,z] of corners) leg(add,[x*(w/2-50),0,z*(d/2-50)],[x*(w/2-70),365,z*(d/2-70)],12,20);
        } else {
          ellipse(add,w,d,520,545);
          pedestal(add,[[radius*.55,0],[radius*.55,12],[30,35],[18,300],[25,500],[80,520]]);
        }
        break;
      }
      case 'chair':
        if (w <= 100 || d <= 140) return null;
        for (const side of sides){
          leg(add,[side*(w/2-40),0,d/2-50],[side*(w/2-50),440,d/2-70],12,18);
          leg(add,[side*(w/2-40),0,back+30],[side*(w/2-50),860,back+70],12,18);
          add(20,d-120,180,205,side*(w/2-45));
        }
        add(w-80,20,150,175,0,d/2-60);
        add(w-80,20,150,175,0,back+50);
        add(w-60,d-100,410,450);
        add(w-40,d-80,440,490,0,5);
        tiltedBox(add,w-80,150,25,735,back+65,-.12);
        tiltedBox(add,w-80,25,20,532.5,back+55,-.12);
        break;
      case 'officechair': {
        const radius = Math.min(w,d)*.46;
        add(radius*1.9+52,radius*1.9+52,0,122);
        add(120,120,80,130);
        add(72,72,120,340);
        add(220,220,340,390,0,20);
        add(w*.78,d*.72,380,410,0,40);
        add(w*.8,d*.74,400,480,0,50);
        add(40,Math.abs(back+100)+40,340,620,0,(back+100)/2);
        const tilt = Math.PI/2-.12;
        tiltedBox(add,w*.72,30,600,880+15*Math.cos(tilt),back+60+15*Math.sin(tilt),tilt);
        tiltedBox(add,w*.68,560,6,880,back+85,-.12);
        tiltedBox(add,w*.5,80,30,700,back+110,-.12);
        add(116,26,1132,1228,0,back+20);
        add(w*.45,50,1200,1320,0,back+20);
        for (const side of sides){
          add(35,35,420,640,side*w*.4,40);
          add(70,d*.4,630,660,side*w*.4,40);
        }
        break;
      }
      case 'island': {
        if (w <= 120 || d <= 380) return null;
        const depth = d-300, rearCabinet = back+depth/2;
        add(w,d,840,890);
        add(w-120,depth-80,0,100,0,rearCabinet+40);
        add(w-100,depth,100,840,0,rearCabinet);
        for (const side of sides) add(40,d,0,840,side*(w/2-20));
        break;
      }
      case 'barstool': {
        const r = Math.min(w,d)/2;
        for (const [x,z] of corners) leg(add,[x*r*.72,0,z*r*.72],[x*r*.4,700,z*r*.4],11);
        const ring = Math.SQRT2*r*(.72-.32*.4), halfSector = Math.PI/12;
        const inner = (ring-8)*Math.cos(halfSector), outer = ring+8;
        const center = (outer+inner)/2;
        for (let i = 0; i < 12; i++){
          const turn = i*30, angle=turn*radians;
          add(2*outer*Math.sin(halfSector),outer-inner,272,288,center*Math.sin(angle),center*Math.cos(angle),-turn);
        }
        const diameter = 2*r*.97;
        ellipse(add,diameter,diameter,700,775);
        add(r*1.1,r*1.1,690,710);
        break;
      }
      case 'counter':
        if (w <= 10 || d <= 330) return null;
        add(w-10,d-100,0,100,0,-50);
        add(w,d-40,100,820,0,-20);
        add(w+10,d,820,860);
        // The backsplash and upper cupboards are attached parts. The support surface
        // remains the top of the lower counter, at native height 860 mm.
        add(w,10,860,1480,0,back+5);
        add(w,330,1480,2180,0,back+165);
        break;
      default:
        return null;
    }
    return parts;
  }

  App.furnitureCollisionShapes = {boxes};
})();
