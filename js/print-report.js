/* Build a vector floor-plan sheet for the browser's Print / Save PDF dialog. */
(() => {
  'use strict';
  const App = globalThis.App;
  const {tr, esc} = App.core;
  const output = document.createElement('article');
  output.id = 'print-report';

  const styles = document.createElement('style');
  styles.textContent = `
    #print-report{display:none}
    @media print{
      @page{size:A4 portrait;margin:10mm}
      html,body.print-report-ready{height:auto!important;overflow:visible!important;background:#fff!important}
      body.print-report-ready > :not(#print-report){display:none!important}
      body.print-report-ready #print-report{
        display:block!important;width:100%;color:#241f19;background:white;
        font:9pt/1.35 -apple-system,"PingFang SC",system-ui,sans-serif;
        print-color-adjust:exact;-webkit-print-color-adjust:exact;
      }
      #print-report :is(h1,h2,p,figure,table){margin:0}
      #print-report h1{font-size:20pt;line-height:1.1;margin-bottom:2mm;overflow-wrap:anywhere}
      #print-report h2{font-size:12pt;margin-bottom:1.5mm}
      #print-report .print-heading{display:block;padding:0 0 3mm;background:white;border-bottom:.35mm solid #6d5140}
      #print-report .print-plan{margin-top:3mm;break-inside:avoid}
      #print-report .print-plan > svg{display:block;width:100%;height:114mm;background:white}
      #print-report .print-plan figcaption{margin:1mm 0 3mm;color:#5e534a}
      #print-report .print-tables{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr);gap:5mm}
      #print-report table{width:100%;border-collapse:collapse;line-height:1.25;font-size:8.5pt}
      #print-report :is(th,td){padding:1mm;vertical-align:top;text-align:left;border-bottom:.2mm solid #ddd5cc}
      #print-report th{background:#eee8df;color:#392e26}
      #print-report td:first-child{overflow-wrap:anywhere}
      #print-report .print-number{text-align:right;white-space:nowrap}
      #print-report tr{break-inside:avoid}
      #print-report .print-footnote{margin-top:2mm;color:#5e534a;font-size:8pt;break-inside:avoid}
    }
  `;
  document.head.append(styles);

  function buildDrawing(diagram){
    const svg = App.core.svg.cloneNode(true);
    const {x,y,w,h} = diagram.bounds;
    svg.setAttribute('viewBox', [x,y,w,h].join(' '));
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', tr('带主要尺寸的户型平面图', 'Floor plan with main dimensions'));
    svg.removeAttribute('class');
    svg.removeAttribute('aria-hidden');
    for (const id of ['gGrid','gCeiling','gMountedFurniture','gMeasure','gSel','ceilingSketch','gMep']){
      svg.querySelector('#' + id)?.remove();
    }
    svg.querySelector('#gFurn').innerHTML = App.draw2d.floorFurnitureMarkup();
    const labels = svg.querySelector('#gLabels');
    labels.removeAttribute('display');
    labels.innerHTML = App.draw2d.labelsMarkup();
    const dims = svg.querySelector('#gDims');
    dims.removeAttribute('display');
    dims.innerHTML = diagram.markup;
    const scopedStyle = document.createElementNS(svg.namespaceURI, 'style');
    scopedStyle.textContent = App.dimensions.standaloneStyles
      .replace(/(^|,)(\s*)(\.dim-[\w-]+)/gm, '$1$2#print-plan $3');
    svg.prepend(scopedStyle);

    // The editor and its print sheet share a document. Keep all SVG resource references local to the sheet.
    const remappedIds = new Map([[svg.id, 'print-plan']]);
    for (const element of svg.querySelectorAll('[id]')) remappedIds.set(element.id, 'print-plan-' + element.id);
    for (const element of [svg, ...svg.querySelectorAll('*')]){
      for (const attr of element.attributes){
        if (attr.name === 'id') attr.value = remappedIds.get(attr.value) ?? attr.value;
        else if (attr.value.includes('url(#')){
          attr.value = attr.value.replace(/url\(#([\w-]+)\)/g, (match, id) =>
            remappedIds.has(id) ? 'url(#' + remappedIds.get(id) + ')' : match);
        } else if ((attr.localName === 'href') && attr.value.startsWith('#')){
          const id = attr.value.slice(1);
          if (remappedIds.has(id)) attr.value = '#' + remappedIds.get(id);
        }
      }
      element.removeAttribute('tabindex');
    }
    return svg;
  }

  const money = amount => '¥' + Math.round(amount).toLocaleString();
  const area = value => App.geom.fmt(value) + ' m²';

  function buildTables(){
    const rooms = App.store.ROOMS.map(room => ({
      name:App.core.roomName(room.id),
      counted:room.counted !== false,
      area:App.geom.roomArea(room),
    }));
    const roomTotal = rooms.reduce((total, room) => total + (room.counted ? room.area : 0), 0);
    const floor = App.panel.flooringEstimate();
    const cells = parts => '<tr>' + parts.map((part,index) =>
      '<td' + (index ? ' class="print-number"' : '') + '>' + part + '</td>').join('') + '</tr>';
    const foot = (name,total,cols) => '<tfoot><tr><th scope="row" colspan="' + cols + '">' +
      esc(name) + '</th><th class="print-number">' + total + '</th></tr></tfoot>';
    const roomRows = rooms.map(room => cells([
      esc(room.name) + (room.counted ? '' : ' *'), area(room.area),
    ])).join('');
    const floorRows = floor.rows.map(row => cells([
      esc(App.core.nm(row.name)), area(row.area), esc('¥' + row.price.toLocaleString()), esc(money(row.subtotal)),
    ])).join('');
    return `<div class="print-tables">
      <section><h2>${tr('房间面积','Room areas')}</h2>
        <table><thead><tr><th scope="col">${tr('房间','Room')}</th><th scope="col" class="print-number">${tr('面积','Area')}</th></tr></thead>
        <tbody>${roomRows}</tbody>${foot(tr('套内使用面积','Net floor area'),area(roomTotal),1)}</table>
        ${rooms.some(room => !room.counted) ? '<p class="print-footnote">' +
          tr('* 标记的面积另列。','Areas marked * are listed separately.') + '</p>' : ''}
      </section>
      <section><h2>${tr('地面材料估算','Flooring estimate')}</h2>
        <table><thead><tr><th scope="col">${tr('材料','Material')}</th><th scope="col" class="print-number">${tr('面积','Area')}</th>
        <th scope="col" class="print-number">${tr('元/m²','CNY/m²')}</th><th scope="col" class="print-number">${tr('估算费用','Estimate')}</th></tr></thead>
        <tbody>${floorRows}</tbody>${foot(tr('地面材料合计','Flooring material total'),esc(money(floor.total)),3)}</table>
        <p class="print-footnote">${tr('地面材料费含 5% 损耗，人工、辅料和踢脚线另计。',
          'Flooring prices include 5% waste. Labor, accessories and skirting are separate.')}</p>
      </section>
    </div>`;
  }

  function prepare(){
    const project = App.projects.getActiveProject();
    const title = project?.name || App.store.PLAN.name || tr('未命名项目','Untitled project');
    const scheme = project?.schemes?.find(item => item.id === App.projects.activeSchemeId)?.name;
    const floor = App.duplex?.active();
    const floorLabel = floor ? App.duplex.label(floor) : '';
    const diagram = App.dimensions.printDiagram();
    const dimensions = diagram.width === null ? '' :
      tr('模型外包尺寸', 'Model overall dimensions') + ' ' +
      Math.round(diagram.width) + ' × ' + Math.round(diagram.height) + ' mm · ';
    output.innerHTML = `<header class="print-heading"><h1>${esc(title)}</h1>
      <p>${esc([scheme,floorLabel,tr('户型平面与材料估算','Floor plan and material estimate')].filter(Boolean).join(' · '))}</p></header>
      <figure class="print-plan"><figcaption>${esc(dimensions +
        tr('供方案沟通，现场尺寸以复尺为准。','For design review. Verify dimensions on site.'))}</figcaption></figure>${buildTables()}`;
    output.querySelector('figcaption').before(buildDrawing(diagram));
    if (!output.isConnected) document.body.append(output);
    document.body.classList.add('print-report-ready');
  }

  function print(){
    try{
      prepare();
      window.print();
    } catch {
      clear();
      App.core.toast(tr('无法打开打印。','Could not open the print dialog.'));
    }
  }

  function clear(){
    output.remove();
    document.body.classList.remove('print-report-ready');
  }

  window.addEventListener('beforeprint', prepare);
  window.addEventListener('afterprint', clear);
  App.printReport = {print};
})();
