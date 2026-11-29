'use strict';

(() => {
  const draftHome = './index.html?view=circuit';
  const costs = [
    {id:'labour',label:'Labour Cost',amount:231891.77,description:'GTL crew costs for recorded loading and unloading work.',lines:[['Loading',129485.30],['Unloading',102406.47]],href:'./labour-report-next.html?from=circuit'},
    {id:'manpower',label:'Manpower Cost',amount:85000,description:'Agency labour charges by operation and vehicle type.',lines:[['Loading',32000],['Unloading',53000]],action:['Open manpower rates','./labour-report-next.html?from=circuit#ratePanel']},
    {id:'area',label:'Area Cost',amount:750000,description:'Storage and operating area charged at the applicable job rates.',lines:[['Loading area',0],['Unloading area',750000]]},
    {id:'equipment',label:'Equipment',amount:28000,description:'Equipment and handling charges for the selected job.',lines:[['Forklift',18000],['Reach truck',10000]]},
    {id:'consumables',label:'Consumables',amount:12000,description:'Materials used during warehouse operations.',lines:[['Packaging',7200],['Pallets and labels',4800]]},
    {id:'vas',label:'VAS',amount:0,description:'Value-added services and rework charged to the job.',lines:[['VAS / Rework',0]]},
    {id:'third-party',label:'Third-party Cost',amount:15000,description:'External service charges recorded against the job.',lines:[['Third-party services',15000]]},
    {id:'transport',label:'Transport Cost',amount:42500,description:'Charges for transport associated with the job.',lines:[['Transport services',42500]]}
  ];
  const money = new Intl.NumberFormat('en-LK',{style:'currency',currency:'LKR',minimumFractionDigits:2,maximumFractionDigits:2});
  const total = selected => selected.reduce((cents,item)=>cents+Math.round(item.amount*100),0)/100;
  const format = value => money.format(value);
  const jobTotal = total(costs);
  const percent = new Intl.NumberFormat('en-LK',{style:'percent',maximumFractionDigits:1});
  const share = amount => jobTotal ? percent.format(amount/jobTotal) : '—';
  const categoryColors = {
    labour:'#286a9f',manpower:'#207f73',area:'#586494',equipment:'#825ea1',
    transport:'#378590',consumables:'#a97536',vas:'#718194','third-party':'#a05d70'
  };

  const categoryUrl = item => item.href || './circuit-category.html?cost='+item.id;

  const jobCostTabs = {area:'storage',equipment:'equipment',consumables:'consumables',vas:'vas','third-party':'thirdParty'};

  function node(item) {
    const tab = jobCostTabs[item.id];
    const tag = tab ? 'button' : 'a';
    const action = tab ? `type="button" data-circuit-cost-tab="${tab}" aria-haspopup="dialog"` : `href="${categoryUrl(item)}"`;
    return `<${tag} class="circuit-node circuit-node-${item.id}" style="--tile-accent:${categoryColors[item.id]}" ${action}>
      <span class="circuit-node-copy"><span>${item.label}</span><strong>${format(item.amount)}</strong></span>
      <span class="circuit-arrow" aria-hidden="true">›</span></${tag}>`;
  }

  function analytics() {
    const ranked = [...costs].sort((a,b)=>b.amount-a.amount);
    const highest = ranked[0].amount;
    return `<aside class="circuit-analysis" aria-label="Cost analysis">
      <section class="analysis-panel" aria-labelledby="costMixTitle">
        <h3 id="costMixTitle">Share of Total Job Cost</h3>
        <div class="analysis-donut">
          <canvas class="analysis-pie" width="360" height="360" aria-hidden="true"></canvas>
          <div class="analysis-center" aria-live="polite"><strong>${share(jobTotal)}</strong><span>Total Job Cost</span></div>
        </div>
        <ul class="analysis-legend">${ranked.map(item=>`<li><button type="button" class="analysis-legend-button"
          style="--chart-accent:${categoryColors[item.id]}" data-analysis-cost="${item.id}" aria-pressed="false">
          <span class="analysis-key" aria-hidden="true"></span><span>${item.label}</span><strong>${share(item.amount)}</strong></button></li>`).join('')}</ul>
      </section>
      <section class="analysis-panel" aria-labelledby="costRankingTitle">
        <h3 id="costRankingTitle">Cost by Category</h3>
        <ul class="analysis-ranking">${ranked.map(item=>`<li style="--chart-accent:${categoryColors[item.id]};--bar-width:${highest?item.amount/highest*100:0}%">
          <span>${item.label}</span><strong>${format(item.amount)}</strong><div class="analysis-bar" aria-hidden="true"></div></li>`).join('')}</ul>
      </section>
    </aside>`;
  }

  function drawCostDonut(canvas, selectedId) {
    const ctx = canvas.getContext('2d');
    if (!ctx || !jobTotal) return;
    const center = canvas.width/2;
    const radius = center-5;
    const innerRadius = radius*.53;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    const turn = Math.PI*2;
    const firstAngle = -Math.PI/2;
    const totalCents = Math.round(jobTotal*100);
    const slices = costs.filter(item=>item.amount>0).sort((a,b)=>b.amount-a.amount);
    let cents = 0;
    for (const item of slices) {
      const start = firstAngle + cents/totalCents*turn;
      cents += Math.round(item.amount*100);
      const end = firstAngle + cents/totalCents*turn;
      ctx.beginPath();
      ctx.arc(center,center,radius,start,end);
      ctx.arc(center,center,innerRadius,end,start,true);
      ctx.closePath();
      ctx.globalAlpha = selectedId && selectedId!==item.id ? .28 : 1;
      ctx.fillStyle = categoryColors[item.id];
      ctx.fill();
      ctx.strokeStyle = '#f9fcfd';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawCircuit(layout) {
    const canvas = layout.querySelector('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    const totalCard = layout.querySelector('.circuit-total');
    const nodes = [...layout.querySelectorAll('.circuit-node')];
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let layoutWidth = 0;
    let layoutHeight = 0;
    let routes = [];
    let frame;
    let cycleStart;
    const handoff = 420;
    const arrival = 2100;
    const hold = 320;
    const cycle = 2850;

    function paint(time) {
      cycleStart ??= time;
      const moving = !reducedMotion.matches;
      const phase = (time-cycleStart)%cycle;
      totalCard.classList.toggle('circuit-total-receiving',moving&&phase>=arrival&&phase<arrival+hold);
      context.clearRect(0,0,layoutWidth,layoutHeight);
      routes.forEach(({points,lengths,length},index)=>{
        const [startX,startY] = points[0];
        const [endX,endY] = points.at(-1);
        context.beginPath();
        context.moveTo(startX,startY);
        for (const [x,y] of points.slice(1)) context.lineTo(x,y);
        context.lineWidth = 1.65;
        context.lineJoin = 'round';
        context.strokeStyle = '#729da7';
        context.stroke();
        context.fillStyle = '#31867f';
        context.beginPath();
        context.arc(startX,startY,2.2,0,2*Math.PI);
        context.fill();
        context.beginPath();
        if (index===0) {
          context.moveTo(endX,endY);
          context.lineTo(endX-7,endY-4);
          context.lineTo(endX-7,endY+4);
          context.closePath();
        } else {
          context.arc(endX,endY,2.2,0,2*Math.PI);
        }
        context.fill();
        if (!moving || !length) return;
        const startAt = index===1 ? handoff : 0;
        const endAt = index===0 ? handoff : arrival;
        if (phase<startAt || phase>(index===0 ? endAt : endAt+hold)) return;
        let distance = Math.min(1,(phase-startAt)/(endAt-startAt))*length;
        let segment = 0;
        while (segment<lengths.length-1 && distance>lengths[segment]) distance -= lengths[segment++];
        const [x,y] = points[segment];
        const [nextX,nextY] = points[segment+1];
        const progress = lengths[segment] ? distance/lengths[segment] : 0;
        context.beginPath();
        context.arc(x+(nextX-x)*progress,y+(nextY-y)*progress,2.3,0,2*Math.PI);
        context.fillStyle = '#168d80';
        context.fill();
      });
      if (moving) frame = requestAnimationFrame(paint);
    }

    function resize() {
      cancelAnimationFrame(frame);
      const bounds = layout.getBoundingClientRect();
      const card = totalCard.getBoundingClientRect();
      layoutWidth = bounds.width;
      layoutHeight = bounds.height;
      if (!layoutWidth || !layoutHeight) return;
      const ratio = Math.min(devicePixelRatio || 1,2);
      canvas.width = Math.round(layoutWidth*ratio);
      canvas.height = Math.round(layoutHeight*ratio);
      context.setTransform(ratio,0,0,ratio,0,0);
      const portX = card.left-bounds.left;
      const [labour,manpower,...otherNodes] = nodes;
      const labourBox = labour.getBoundingClientRect();
      const manpowerBox = manpower.getBoundingClientRect();
      const labourX = labourBox.right-bounds.left;
      const labourY = labourBox.top-bounds.top+labourBox.height/2;
      const manpowerX = manpowerBox.left-bounds.left;
      const manpowerY = manpowerBox.top-bounds.top+manpowerBox.height/2;
      const labourRoute = [[labourX,labourY],[manpowerX,manpowerY]];

      const totalNodes = [manpower,...otherNodes];
      const portHeight = card.height/(totalNodes.length+1);
      const totalRoutes = totalNodes.map((node,index)=>{
        const box = node.getBoundingClientRect();
        const startX = box.right-bounds.left;
        const startY = box.top-bounds.top+box.height/2;
        const endY = card.top-bounds.top+portHeight*(index+1);
        const span = portX-startX;
        return [[startX,startY],[startX+span*.28,startY],[portX-span*.18,endY],[portX,endY]];
      });
      routes = [labourRoute,...totalRoutes].map(points=>{
        const lengths = points.slice(1).map(([x,y],i)=>Math.hypot(x-points[i][0],y-points[i][1]));
        return {points,lengths,length:lengths.reduce((sum,value)=>sum+value,0)};
      });
      cycleStart = undefined;
      paint(performance.now());
    }

    new ResizeObserver(resize).observe(layout);
    reducedMotion.addEventListener('change',resize);
    resize();
  }

  const mount = document.getElementById('costCircuit');
  if (mount) {
    const brand = document.createElement('div');
    brand.className = 'circuit-brand';
    brand.innerHTML = '<strong>GTL</strong><span>Job Costing</span>';
    const header = document.querySelector('.dashboard-header');
    header.prepend(brand);
    const dashboardLink = document.createElement('a');
    dashboardLink.className = 'circuit-home-link';
    dashboardLink.href = './index.html';
    dashboardLink.textContent = 'Back to Dashboard';
    header.append(dashboardLink);
    const workforce = costs.slice(0,2);
    const order = ['area','equipment','transport','consumables','vas','third-party'];
    mount.innerHTML = `<div class="circuit-section-head"><h2 id="costCircuitTitle">Job Cost Breakdown</h2><span class="circuit-preview-label">Sample data</span></div>
      <p class="circuit-status" role="status"></p>
      <div class="circuit-stage"><div class="circuit-layout">
        <canvas class="circuit-wiring" aria-hidden="true"></canvas>
        <div class="circuit-sources">
          ${node(workforce[0])}
          <span class="circuit-plus" aria-label="plus">+</span>
          ${node(workforce[1])}
          ${order.map(id=>node(costs.find(item=>item.id===id))).join('')}
        </div>
        <div class="circuit-total"><span>Total Job Cost</span><strong>${format(jobTotal)}</strong></div>
      </div>${analytics()}</div>`;
    mount.hidden = false;
    const donut = mount.querySelector('.analysis-pie');
    const legend = mount.querySelector('.analysis-legend');
    const center = mount.querySelector('.analysis-center');
    drawCostDonut(donut);
    legend.addEventListener('click',event=>{
      const button = event.target.closest('[data-analysis-cost]');
      if (!button) return;
      const item = button.getAttribute('aria-pressed')==='true' ? null : costs.find(cost=>cost.id===button.dataset.analysisCost);
      for (const option of legend.querySelectorAll('button')) option.setAttribute('aria-pressed',String(item?.id===option.dataset.analysisCost));
      center.querySelector('strong').textContent = share(item?.amount??jobTotal);
      center.querySelector('span').textContent = item?.label??'Total Job Cost';
      drawCostDonut(donut,item?.id);
    });
    drawCircuit(mount.querySelector('.circuit-layout'));
    mount.addEventListener('click',event=>{
      const button = event.target.closest('[data-circuit-cost-tab]');
      if (button) {
        if (button.disabled || document.getElementById('costSettings').open) return;
        button.disabled = true;
        void openJobCosting(button.dataset.circuitCostTab,mount.querySelector('.circuit-status')).finally(()=>{button.disabled=false;});
        return;
      }
      const link = event.target.closest('a.circuit-node');
      if (!link || event.defaultPrevented || event.button!==0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      event.preventDefault();
      const page = document.body;
      if (page.classList.contains('circuit-page-leaving')) return;
      page.classList.add('circuit-page-leaving');
      const fallback = setTimeout(navigate,290);
      function navigate() {
        page.removeEventListener('animationend',finish);
        clearTimeout(fallback);
        location.assign(link.href);
      }
      function finish(event) {
        if (event.target===page && event.animationName==='circuit-page-out') navigate();
      }
      page.addEventListener('animationend',finish);
    });
    window.addEventListener('pageshow',()=>document.body.classList.remove('circuit-page-leaving'));
    return;
  }

  const detail = document.getElementById('circuitCategory');
  if (!detail) return;
  const key = new URLSearchParams(location.search).get('cost');
  const item = costs.find(cost=>cost.id===key);
  if (!item) {
    detail.textContent = 'Select a cost category from the dashboard.';
    return;
  }
  document.title = item.label+' · GTL';
  detail.innerHTML = `<p class="circuit-context">Draft · Sample amounts</p>
    <h1>${item.label}</h1><p>${item.description}</p>
    <strong class="category-amount">${format(item.amount)}</strong>
    <dl class="category-lines">${item.lines.map(([label,amount])=>`<div><dt>${label}</dt><dd>${format(amount)}</dd></div>`).join('')}</dl>
    ${item.action?`<a class="category-action" href="${item.action[1]}">${item.action[0]} →</a>`:''}`;
  document.querySelector('.category-back').href = draftHome;
})();
