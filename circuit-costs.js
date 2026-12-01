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
  let displayCosts = costs;
  let jobTotal = total(displayCosts);
  const amountText = amount=>amount===null?'—':format(amount);
  const percent = new Intl.NumberFormat('en-LK',{style:'percent',maximumFractionDigits:1});
  const share = amount => jobTotal && amount!==null ? percent.format(amount/jobTotal) : '—';
  const categoryColors = {
    labour:'#286a9f',manpower:'#207f73',area:'#586494',equipment:'#825ea1',
    transport:'#378590',consumables:'#a97536',vas:'#718194','third-party':'#a05d70'
  };

  const categoryUrl = item => item.href || item.action?.[1] || './circuit-category.html?cost='+item.id;

  const jobCostTabs = {manpower:'manpower',area:'storage',equipment:'equipment',consumables:'consumables',vas:'vas','third-party':'thirdParty'};

  function node(item) {
    const tab = jobCostTabs[item.id];
    const tag = tab ? 'button' : 'a';
    const action = tab ? `type="button" data-circuit-cost-tab="${tab}" aria-haspopup="dialog"` : `href="${categoryUrl(item)}"`;
    return `<${tag} class="circuit-node circuit-node-${item.id}" style="--tile-accent:${categoryColors[item.id]}" ${action}>
      <span class="circuit-node-copy"><span>${item.label}</span><strong>${amountText(item.amount)}</strong></span>
      <span class="circuit-arrow" aria-hidden="true">›</span></${tag}>`;
  }

  function analytics() {
    const ranked = [...displayCosts].sort((a,b)=>(b.amount??-1)-(a.amount??-1));
    const highest = ranked[0].amount;
    return `<aside class="circuit-analysis" aria-label="Cost analysis">
      <section class="analysis-panel" aria-labelledby="costMixTitle">
        <h3 id="costMixTitle">Share of Total Job Cost</h3>
        <div class="analysis-donut">
          <canvas class="analysis-pie" width="360" height="360" aria-hidden="true"></canvas>
          <div class="analysis-center" aria-live="polite"><strong>${share(jobTotal)}</strong><span>Recorded Job Cost</span></div>
        </div>
        <ul class="analysis-legend">${ranked.map(item=>`<li><button type="button" class="analysis-legend-button"
          style="--chart-accent:${categoryColors[item.id]}" data-analysis-cost="${item.id}" aria-pressed="false">
          <span class="analysis-key" aria-hidden="true"></span><span>${item.label}</span><strong>${share(item.amount)}</strong></button></li>`).join('')}</ul>
      </section>
      <section class="analysis-panel" aria-labelledby="costRankingTitle">
        <h3 id="costRankingTitle">Cost by Category</h3>
        <ul class="analysis-ranking">${ranked.map(item=>`<li style="--chart-accent:${categoryColors[item.id]};--bar-width:${highest?item.amount/highest*100:0}%">
          <span>${item.label}</span><strong>${amountText(item.amount)}</strong><div class="analysis-bar" aria-hidden="true"></div></li>`).join('')}</ul>
      </section>
    </aside>`;
  }

  function drawCostDonut(canvas, selectedId) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    if (!jobTotal) return;
    const center = canvas.width/2;
    const radius = center-5;
    const innerRadius = radius*.53;
    const turn = Math.PI*2;
    const firstAngle = -Math.PI/2;
    const totalCents = Math.round(jobTotal*100);
    const slices = displayCosts.filter(item=>item.amount>0).sort((a,b)=>b.amount-a.amount);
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

  function costPeriodForm(){
    return `<form class="review-period" aria-label="Cost period">
        <div class="circuit-month-control">
          <span id="circuitMonthLabel">Month</span>
          <div class="circuit-month-fields">
            <select name="month" aria-label="Month"></select>
            <select name="year" aria-label="Year"></select>
          </div>
        </div>
        <div class="circuit-week-control"><span>Week</span><select name="week" aria-label="Week"><option value="">All weeks</option></select></div>
        <div class="circuit-date-control">
          <span id="circuitRangeLabel">Date Range</span>
          <button type="button" id="circuitRangeButton" aria-haspopup="dialog" aria-controls="rangeDialog" aria-labelledby="circuitRangeLabel circuitRangeText">
            <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>
            <span id="circuitRangeText">Select dates</span>
          </button>
        </div>
        <p id="reviewPeriodStatus" role="status"></p>
      </form>`;
  }

  function periodDropdown(select){
    const picker = document.createElement('div');
    picker.className = 'circuit-picker';
    picker.innerHTML = '<button class="circuit-picker-trigger" type="button" aria-expanded="false"></button><div class="circuit-picker-options" hidden></div>';
    select.after(picker);
    select.hidden = true;
    const trigger = picker.firstElementChild;
    const options = picker.lastElementChild;
    function setOpen(open){
      trigger.setAttribute('aria-expanded',String(open));
      options.hidden = !open;
    }
    function sync(){
      const label = select.selectedOptions[0]?.text || 'Select '+select.name;
      trigger.textContent = label;
      trigger.setAttribute('aria-label',select.getAttribute('aria-label')+', '+label);
      trigger.disabled = select.disabled;
      options.replaceChildren(...Array.from(select.options).filter(option=>!option.disabled).map(option=>{
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = option.text;
        button.setAttribute('aria-pressed',String(option.selected));
        button.addEventListener('click',()=>{
          select.value = option.value;
          select.dispatchEvent(new Event('change',{bubbles:true}));
          setOpen(false);
          trigger.focus();
        });
        return button;
      }));
    }
    trigger.addEventListener('click',()=>{
      if(!options.hidden){setOpen(false);return;}
      setOpen(true);
      (options.querySelector('[aria-pressed="true"]') ?? options.firstElementChild)?.focus();
    });
    picker.addEventListener('keydown',event=>{
      if(event.key==='Escape' && !options.hidden){
        setOpen(false);
        trigger.focus();
      }
      if(!['ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      if(options.hidden){trigger.click();return;}
      const next = event.key==='ArrowDown' ? event.target.nextElementSibling : event.target.previousElementSibling;
      if(next?.parentElement===options) next.focus();
    });
    picker.addEventListener('focusout',event=>{
      if(!picker.contains(event.relatedTarget)) setOpen(false);
    });
    document.addEventListener('pointerdown',event=>{
      if(!picker.contains(event.target)) setOpen(false);
    });
    return sync;
  }

  function bindCostPeriod(mount,onChange){
    const form = mount.querySelector('form');
    const {month,year,week} = form.elements;
    const names = new Intl.DateTimeFormat('en-LK',{month:'long',timeZone:'UTC'});
    month.replaceChildren(new Option('Select month',''),...Array.from({length:12},(_,index)=>
      new Option(names.format(new Date(Date.UTC(2026,index,1))),String(index+1).padStart(2,'0'))));
    month.options[0].disabled = true;
    year.replaceChildren(new Option('2026'),new Option('2027'));
    const syncDropdowns = [month,year,week].map(periodDropdown);
    const monthValue = ()=>month.value && year.value ? year.value+'-'+month.value : '';
    const setMonth = (value,full=true)=>{
      year.value = value.slice(0,4);
      month.value = full ? value.slice(5,7) : '';
    };
    const resetMonth = ()=>{
      const value = document.getElementById('monthFilter').value || defaultDashboardMonth;
      setMonth(/^(2026|2027)-/.test(value)?value:'2026'+value.slice(4));
    };
    const status = mount.querySelector('#reviewPeriodStatus');
    const rangeButton = mount.querySelector('#circuitRangeButton');
    const rangeText = mount.querySelector('#circuitRangeText');
    let applied;
    let monthWeeks = new Map();
    function updatePeriod(bounds,label){
      syncDropdowns.forEach(sync=>sync());
      applied = [bounds.date,bounds.periodEnd,label ?? [bounds.date,bounds.periodEnd].join(' – ')];
      status.textContent = '';
      rangeText.textContent = applied.slice(0,2).join(' – ');
      onChange(...applied);
    }
    function updateWeeks(){
      week.replaceChildren(new Option('All weeks',''));
      week.disabled = !monthValue();
      monthWeeks = new Map();
      if(week.disabled) return;
      const bounds=monthBounds(monthValue());
      for(let cursor=monday(bounds.date);cursor<=bounds.periodEnd;cursor=addDays(cursor,7)){
        const first = cursor<bounds.date ? bounds.date : cursor;
        const sunday = addDays(cursor,6);
        const last = sunday>bounds.periodEnd ? bounds.periodEnd : sunday;
        monthWeeks.set(cursor,{date:first,periodEnd:last});
        week.add(new Option('Week '+String(weekNumber(cursor)).padStart(2,'0'),cursor));
      }
    }
    function applyMonth(){
      const selected = monthValue();
      if(!selected) return;
      updateWeeks();
      updatePeriod(monthBounds(selected),month.selectedOptions[0].text+' '+year.value);
    }
    month.addEventListener('change',applyMonth);
    year.addEventListener('change',applyMonth);
    week.addEventListener('change',()=>{
      if(!monthValue()) return;
      if(!week.value){applyMonth();return;}
      updatePeriod(monthWeeks.get(week.value),week.selectedOptions[0].text+' · '+month.selectedOptions[0].text+' '+year.value);
    });
    rangeButton.addEventListener('click',()=>{
      openDashboardCalendar(...(applied??['','']),(start,end)=>{
        if(!start || !end){
          if(!monthValue()) resetMonth();
          applyMonth();
          return;
        }
        const bounds = monthBounds(start.slice(0,7));
        setMonth(start,bounds.date===start && bounds.periodEnd===end);
        updateWeeks();
        updatePeriod({date:start,periodEnd:end},monthValue()?month.selectedOptions[0].text+' '+year.value:undefined);
      });
    });
    form.addEventListener('submit',event=>event.preventDefault());
    document.addEventListener('dashboard-cost-review-update',()=>{if(applied) onChange(...applied);});
    resetMonth();
    applyMonth();
  }

  function renderCostReview(mount) {
    mount.classList.add('cost-review');
    mount.innerHTML = `<div class="review-heading">
      <div><h2 id="costCircuitTitle">Job Cost Review</h2><p id="reviewContext"></p></div>
    </div>
    <div class="review-period-layout">
      ${costPeriodForm()}
      <div class="review-results" aria-live="polite"></div>
    </div>`;
    mount.hidden = false;
    const results = mount.querySelector('.review-results');
    function refresh(start,end){
      const applied = [start,end];
      const {context,lines,labourNote} = dashboardCostReview(...applied);
      mount.querySelector('#reviewContext').textContent = [context,applied.join(' – ')].filter(Boolean).join(' · ');
      const dated = costs.map(item=>{
        const entries = lines[item.id]??[];
        return {...item,lines:entries,amount:entries.length?total(entries.map(([,amount])=>({amount}))):null};
      });
      const available = dated.filter(item=>item.amount!==null);
      const sum = total(available);
      const workforce = available.find(item=>item.id==='labour');
      const ranked = dated.sort((a,b)=>(b.amount??-1)-(a.amount??-1));
      const largest = ranked[0];
      const amountText = amount=>amount===null?'—':format(amount);
      const part = amount => amount===null||!sum?'—':percent.format(amount/sum);
      const appliedLabel = available.length?'Published labour, dated charges and full-month area where available.':'No recorded costs found for this period.';
      results.innerHTML = `<div class="review-kpis">
        <section><h3>Recorded Job Cost</h3><strong>${available.length?format(sum):'—'}</strong><p>${available.length} of ${costs.length} categories available</p></section>
        <section><h3>Labour Cost</h3><strong>${amountText(workforce?.amount??null)}</strong><p>${part(workforce?.amount??null)} of recorded cost</p></section>
        <section><h3>${largest.amount===null?'Largest Category':largest.label}</h3><strong>${amountText(largest.amount)}</strong><p>${part(largest.amount)} of recorded cost</p></section>
      </div>
      <section class="review-breakdown" aria-labelledby="reviewBreakdownTitle">
        <h3 id="reviewBreakdownTitle">Cost Breakdown</h3>
        <div class="review-columns" aria-hidden="true"><span>Category</span><span>Amount (LKR)</span><span>Share</span></div>
        ${ranked.map(item=>`<details class="review-row">
          <summary><span class="review-category"><i style="--accent:${categoryColors[item.id]}" aria-hidden="true"></i>${item.label}</span>
            <strong>${amountText(item.amount)}</strong>
            <span class="review-share"><span>${part(item.amount)}</span><span class="review-meter" aria-hidden="true"><i style="width:${sum&&item.amount!==null?100*item.amount/sum:0}%;--accent:${categoryColors[item.id]}"></i></span></span></summary>
          ${item.lines.length?`<dl>${item.lines.map(([label,amount])=>`<div><dt>${label}</dt><dd>${format(amount)}</dd></div>`).join('')}</dl>`:'<p class="review-unavailable">No period cost data available.</p>'}
        </details>`).join('')}
      </section><p class="review-data-note">${appliedLabel} ${labourNote}</p>`;
    }
    bindCostPeriod(mount,refresh);
  }

  const mount = document.getElementById('costCircuit');
  if (mount) {
    if (new URLSearchParams(location.search).get('layout')==='review') {
      renderCostReview(mount);
      return;
    }
    displayCosts = costs.map(item=>({...item,amount:null}));
    jobTotal = 0;
    const workforce = displayCosts.slice(0,2);
    const order = ['area','equipment','transport','consumables','vas','third-party'];
    mount.innerHTML = `${costPeriodForm()}
      <div class="circuit-section-head"><h2 id="costCircuitTitle">Job Cost Overview</h2></div>
      <p class="circuit-status" role="status"></p><p class="circuit-labour-note" role="status"></p>
      <div class="circuit-stage"><div class="circuit-layout">
        <canvas class="circuit-wiring" aria-hidden="true"></canvas>
        <div class="circuit-sources">
          ${node(workforce[0])}
          <span class="circuit-plus" aria-label="plus">+</span>
          ${node(workforce[1])}
          ${order.map(id=>node(displayCosts.find(item=>item.id===id))).join('')}
        </div>
        <div class="circuit-total"><span>Recorded Job Cost</span><strong>—</strong></div>
      </div><div class="circuit-period-analysis">${analytics()}</div></div>`;
    mount.hidden = false;
    const analysis = mount.querySelector('.circuit-period-analysis');
    const totalLabel = mount.querySelector('.circuit-total span');
    const totalAmount = mount.querySelector('.circuit-total strong');
    const title = mount.querySelector('#costCircuitTitle');
    const currentLink = document.querySelector('.circuit-view-link');
    currentLink?.setAttribute('aria-current','page');
    bindCostPeriod(mount,(start,end,periodLabel)=>{
      const {lines,labourNote} = dashboardCostReview(start,end);
      mount.querySelector('.circuit-labour-note').textContent = labourNote.replace(/ across all customers(?=\.)/,'').replace(/^Labour Cost covers all customers in the Labour Report\.\s*/,'');
      displayCosts = costs.map(item=>{
        const entries = lines[item.id];
        return {...item,amount:entries?.length ? total(entries.map(([,amount])=>({amount}))):null};
      });
      const available = displayCosts.some(item=>item.amount!==null);
      jobTotal = total(displayCosts);
      title.textContent = 'Job Cost Overview · '+periodLabel;
      totalLabel.textContent = 'Recorded Job Cost';
      totalAmount.textContent = available?format(jobTotal):'—';
      for (const item of displayCosts) {
        mount.querySelector('.circuit-node-'+item.id+' strong').textContent = amountText(item.amount);
      }
      analysis.innerHTML = analytics();
      drawCostDonut(analysis.querySelector('.analysis-pie'));
    });
    drawCircuit(mount.querySelector('.circuit-layout'));
    mount.addEventListener('click',event=>{
      const selection = event.target.closest('[data-analysis-cost]');
      if (selection) {
        const item = selection.getAttribute('aria-pressed')==='true' ? null : displayCosts.find(cost=>cost.id===selection.dataset.analysisCost);
        for (const option of analysis.querySelectorAll('[data-analysis-cost]')) option.setAttribute('aria-pressed',String(item?.id===option.dataset.analysisCost));
        const center = analysis.querySelector('.analysis-center');
        center.querySelector('strong').textContent = share(item?item.amount:jobTotal);
        center.querySelector('span').textContent = item?.label??'Recorded Job Cost';
        drawCostDonut(analysis.querySelector('.analysis-pie'),item?.id);
        return;
      }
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
