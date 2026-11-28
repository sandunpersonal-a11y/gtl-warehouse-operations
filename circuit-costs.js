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
  const share = amount => jobTotal ? percent.format(amount/jobTotal)+' of job cost' : '—';

  const categoryUrl = item => item.href || './circuit-category.html?cost='+item.id;

  function node(item) {
    return `<a class="circuit-node circuit-node-${item.id}" href="${categoryUrl(item)}">
      <span class="circuit-node-copy"><span>${item.label}</span><strong>${format(item.amount)}</strong><small>${share(item.amount)}</small></span>
      <span class="circuit-arrow" aria-hidden="true">›</span></a>`;
  }

  function drawCircuit(layout) {
    const canvas = layout.querySelector('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    const totalCard = layout.querySelector('.circuit-total');
    const workforceCard = layout.querySelector('.circuit-workforce-total');
    const nodes = [...layout.querySelectorAll('a.circuit-node')];
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let layoutWidth = 0;
    let layoutHeight = 0;
    let routes = [];
    let frame;

    function paint(time = 0) {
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
        if (reducedMotion.matches || !length) return;
        let distance = (time*.065+index*41)%length;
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
      if (!reducedMotion.matches) frame = requestAnimationFrame(paint);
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

      const workforceBox = workforceCard.getBoundingClientRect();
      const workforceX = workforceBox.left-bounds.left+workforceBox.width/2;
      const workforceRoute = [[workforceX,manpowerBox.bottom-bounds.top],[workforceX,workforceBox.top-bounds.top]];
      const totalNodes = [workforceCard,...otherNodes];
      const portHeight = card.height/(totalNodes.length+1);
      const totalRoutes = totalNodes.map((node,index)=>{
        const box = node.getBoundingClientRect();
        const startX = box.right-bounds.left;
        const startY = box.top-bounds.top+box.height/2;
        const endY = card.top-bounds.top+portHeight*(index+1);
        const span = portX-startX;
        return [[startX,startY],[startX+span*.28,startY],[portX-span*.18,endY],[portX,endY]];
      });
      routes = [labourRoute,workforceRoute,...totalRoutes].map(points=>{
        const lengths = points.slice(1).map(([x,y],i)=>Math.hypot(x-points[i][0],y-points[i][1]));
        return {points,lengths,length:lengths.reduce((sum,value)=>sum+value,0)};
      });
      paint();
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
    mount.innerHTML = `<h2 id="costCircuitTitle" class="circuit-sr">Job costing circuit</h2>
      <div class="circuit-layout">
        <canvas class="circuit-wiring" aria-hidden="true"></canvas>
        <div class="circuit-sources">
          ${node(workforce[0])}
          <span class="circuit-plus" aria-label="plus">+</span>
          ${node(workforce[1])}
          <div class="circuit-node circuit-workforce-total"><span class="circuit-node-copy"><span>Total Workforce Cost</span><strong>${format(total(workforce))}</strong><small>${share(total(workforce))}</small></span></div>
          ${order.map(id=>node(costs.find(item=>item.id===id))).join('')}
        </div>
        <div class="circuit-total"><span>Total Job Cost</span><strong>${format(jobTotal)}</strong><small>${share(jobTotal)} · Sample data</small></div>
      </div>`;
    mount.hidden = false;
    drawCircuit(mount.querySelector('.circuit-layout'));
    mount.addEventListener('click',event=>{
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
