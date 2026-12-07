'use strict';

(() => {
  const el = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const manpowerView = params.get('mode')==='manpower';
  const requestedMonth = params.get('month');
  let openRequestedPayrollIssues = !manpowerView && params.get('report')==='payroll-issues';
  if (manpowerView) {
    document.documentElement.dataset.manpowerView = '';
    el('labourReportHeading').textContent = 'Manpower Cost';
    el('registerTitle').textContent = 'Monthly Manpower Operations';
    el('manpowerRateColumn').hidden = false;
  }

  const make = (tag, value) => Object.assign(document.createElement(tag), {textContent:value});
  const monthLabel = new Intl.DateTimeFormat('en-LK',{month:'long',timeZone:'UTC'});
  const monthNames = Array.from({length:12},(_,index)=>monthLabel.format(new Date(Date.UTC(2026,index,1))));
  function selectedMonth(id) {
    const month = el(id+'Name').value;
    const year = el(id+'Year').value;
    return /^(?:19|[2-9]\d)\d{2}$/.test(year) && /^(?:0[1-9]|1[0-2])$/.test(month) ? year+'-'+month : '';
  }
  function setMonth(id, value) {
    const [year,month] = value.split('-');
    el(id+'Year').value = year;
    el(id+'Name').value = month;
  }
  const pageSize = 25;
  let operations = [];
  let page = 0;
  let reportMonth = '';
  let role = '';
  let rateScopes = false;
  let loadVersion = 0;
  let pending = null;
  let filteredRows = [];
  let departmentSummary = [];
  const speech = window.speechSynthesis;
  let reportSpeech = null;
  let profile = null;
  let photoUrl = '';
  let efficiencyVersion = 0;
  const sriLankaTime = new Intl.DateTimeFormat('en-LK',{timeZone:'Asia/Colombo',dateStyle:'medium',timeStyle:'short'});
  const localMonths = new Map();
  let rates = new Map();
  const keys = labourAgencyRateKey;
  const hourText = new Intl.NumberFormat('en-LK',{minimumFractionDigits:1,maximumFractionDigits:2});
  const currency = new Intl.NumberFormat('en-LK',{style:'currency',currency:'LKR'});
  const elapsed = row => (Date.parse(row.end+'Z')-Date.parse(row.start+'Z'))/3600000;
  const duration = value => hourText.format(value)+' h';
  function averageVehicleTime(hours, operations) {
    const minutes = Math.round(hours*60/operations);
    return minutes<60 ? minutes+'m' : Math.floor(minutes/60)+'h'+(minutes%60?' '+minutes%60+'m':'');
  }

  // The workbook stores the customer name before its comma-separated address.
  const shortCustomer = value => String(value??'').split(',')[0].trim() || String(value??'').trim();
  function refreshCustomers() {
    const account = el('account').value;
    const select = el('customerFilter');
    const customers = account ? [...new Set(operations.filter(row=>row.account===account).map(row=>row.customer).filter(Boolean))] : [];
    customers.sort((a,b)=>shortCustomer(a).localeCompare(shortCustomer(b))||a.localeCompare(b));
    const labels = new Map();
    for (const customer of customers) {
      const name = shortCustomer(customer);
      labels.set(name,(labels.get(name)??0)+1);
    }
    const options = customers.length===1 ? [] : [
      new Option(customers.length>1?'All customers':account?'No customers':'Select a department','')
    ];
    select.replaceChildren(...options,...customers.map(customer=>{
      const name = shortCustomer(customer);
      const option = new Option(labels.get(name)>1?customer:name,customer);
      option.title = customer;
      return option;
    }));
    select.value = customers.length===1?customers[0]:'';
    select.disabled = !customers.length;
  }

  function updateDepartmentSummary(rows, count, time) {
    const account = el('account').value;
    const customer = el('customerFilter').value;
    const subject = customer ? shortCustomer(customer)+' in '+account : account;
    el('departmentSummary').hidden = !account;
    if (!account) return;

    const vehicles = n => n.toLocaleString('en-LK')+(n===1?' vehicle operation':' vehicle operations');
    const hourPhrase = n => hourText.format(n)+(n===1?' hour':' hours');
    const month = new Intl.DateTimeFormat('en-LK',{month:'long',year:'numeric',timeZone:'UTC'})
      .format(new Date(reportMonth+'-01T00:00:00Z'));
    const total = time.loading+time.unloading;
    const overview = rows.length
      ? 'In '+month+', '+subject+' recorded '+vehicles(rows.length)+' across '+hourPhrase(total)+' of combined loading and unloading time for the current filters.'
      : 'No vehicle operations matched the current filters for '+subject+' in '+month+'.';
    departmentSummary = [overview];
    if (rows.length) {
      departmentSummary.push(
        'Loading accounted for '+vehicles(count.loading)+' and '+hourPhrase(time.loading)+'.',
        'Unloading accounted for '+vehicles(count.unloading)+' and '+hourPhrase(time.unloading)+'.'
      );
      if (total>0 && time.loading!==time.unloading) {
        const higher = time.loading>time.unloading?'Loading':'Unloading';
        const share = Math.round(Math.max(time.loading,time.unloading)/total*100);
        departmentSummary.push(higher+' took the larger share of recorded operation time, at '+share+' percent.');
      }
    }
    el('departmentBrief').textContent = overview;
    el('departmentReportScope').textContent = [account,month,customer?shortCustomer(customer):'All customers'].join(' · ');
    el('departmentNarrative').replaceChildren(...departmentSummary.map(sentence=>make('p',sentence)));
  }

  const agencyRate = row => resolveLabourAgencyRate(rates,row);

  function agencyScopeRows() {
    const department = el('account').value;
    const customer = el('customerFilter').value;
    return operations.filter(row=>row.agent && (!department || row.account===department) &&
      (!customer || row.customer===customer));
  }

  function refreshAgencyOptions() {
    const selector = el('rateAgent');
    const selected = selector.value;
    const rows = manpowerView ? agencyScopeRows() : operations;
    const agents = [...new Set(rows.map(row=>row.agent).filter(Boolean))].sort();
    selector.replaceChildren(...agents.map(agent=>new Option(agent)));
    if (agents.includes(selected)) selector.value = selected;
    el('ratePanel').hidden = !agents.length;
  }

  function manpowerCost(rows) {
    let cents = 0;
    let priced = 0;
    let missing = 0;
    for (const row of rows) {
      if (!row.agent) continue;
      const rate = agencyRate(row);
      if (!Number.isFinite(rate)) {
        missing++;
        continue;
      }
      cents += Math.round(rate*100);
      priced++;
    }
    return {amount:priced || !missing ? cents/100 : null,missing};
  }

  function showManpowerBreakdown(rows,agent) {
    const department = el('account').value;
    const customer = el('customerFilter').value;
    const scoped = Boolean(department || customer);
    const scope = [reportMonth,department||'All departments',customer?shortCustomer(customer):'All customers'];
    const groups = new Map();
    const mainTypes = ['LRY','20GP','40HC'];
    const displayCost = value=>value===null?'—':currency.format(value);
    for (const row of rows) {
      if (!groups.has(row.account)) groups.set(row.account,[]);
      groups.get(row.account).push(row);
    }
    const departments = [...groups].map(([account,visits])=>({account,visits,cost:manpowerCost(visits)}));
    departments.sort((a,b)=>(b.cost.amount??-1)-(a.cost.amount??-1)||a.account.localeCompare(b.account));
    function departmentRow(account,visits,cost) {
      const counts = mainTypes.map(type=>visits.filter(row=>row.vehicleType===type).length);
      const loading = manpowerCost(visits.filter(row=>row.direction==='loading'));
      const unloading = manpowerCost(visits.filter(row=>row.direction==='unloading'));
      const tr = make('tr','');
      const labels = ['Department','Lorry','20GP','40HC / 40GP','Loading Cost','Unloading Cost','Total Cost'];
      tr.append(...[account,...counts,displayCost(loading.amount),displayCost(unloading.amount),
        displayCost(cost.amount)].map((value,index)=>{
          const cell = make('td',value);
          cell.dataset.column = labels[index];
          return cell;
        }));
      return tr;
    }
    el('manpowerDepartmentRows').replaceChildren(...departments.map(({account,visits,cost})=>departmentRow(account,visits,cost)));
    el('manpowerDepartmentTotal').replaceChildren(...(rows.length
      ? [departmentRow('Grand Total',rows,manpowerCost(rows))] : []));

    el('manpowerBreakdownStatus').textContent = rows.length
      ? [...scope,agent].filter(Boolean).join(' · ')
      : 'No loading or unloading operations for this selection.';
    el('manpowerBreakdownTable').hidden = !rows.length;
    el('manpowerDefaultContext').textContent = [...scope,'LKR per operation'].join(' · ');
    const otherAgents = new Map();
    for(const row of agencyScopeRows()){
      if(!otherAgents.has(row.agent)) otherAgents.set(row.agent,[]);
      otherAgents.get(row.agent).push(row);
    }
    const defaults = new Map();
    for (const [key,rate] of rates) {
      const [name,type,direction,department,customer] = JSON.parse(key);
      if(!['loading','unloading'].includes(direction) || department || customer) continue;
      if(!defaults.has(name)) defaults.set(name,new Map());
      const types = defaults.get(name);
      if(!types.has(type)) types.set(type,{});
      types.get(type)[direction] = rate;
      if(!scoped && !otherAgents.has(name)) otherAgents.set(name,[]);
    }
    el('manpowerBreakdown').hidden = !otherAgents.size && !scoped;
    if (!otherAgents.size) {
      el('manpowerDefaultRates').replaceChildren(make('p','No manpower agents for this selection.'));
      return;
    }
    el('manpowerDefaultRates').replaceChildren(...[...otherAgents].sort(([a],[b])=>a.localeCompare(b)).map(([name,visits])=>{
      const section = make('details','');
      section.className = 'manpower-agent-summary';
      section.open = true;
      const total = manpowerCost(visits);
      section.append(make('summary',name+' · '+(total.amount===null?'—':currency.format(total.amount))+
        (total.missing?' · '+total.missing+' without rates':'')));
      const scroll = make('div','');
      scroll.className = 'scroll';
      scroll.tabIndex = 0;
      scroll.setAttribute('aria-label',name+' loading and unloading rates and costs');
      const table = make('table','');
      const header = make('thead','');
      const row = make('tr','');
      row.append(...['Vehicle Type','Operation','Vehicles','Default Rate','Actual Total'].map(label=>{
        const cell = make('th',label);
        cell.scope = 'col';
        return cell;
      }));
      header.append(row);
      const body = make('tbody','');
      const base = defaults.get(name)??new Map();
      const recordedTypes = new Set(visits.map(visit=>visit.vehicleType||'Unclassified'));
      const types = scoped
        ? new Set([...mainTypes.filter(type=>recordedTypes.has(type)),...recordedTypes])
        : new Set([...mainTypes,...base.keys(),...recordedTypes]);
      const costText = cost=>displayCost(cost.amount)+(cost.missing?' · '+cost.missing+' without rates':'');
      for (const [direction,label] of [['unloading','Unloading'],['loading','Loading']]) {
        const operationRows = visits.filter(visit=>visit.direction===direction);
        for (const type of types) {
          const rows = operationRows.filter(visit=>(visit.vehicleType||'Unclassified')===type);
          const rate = base.get(type)?.[direction];
          const line = make('tr','');
          line.append(...[type==='LRY'?'Lorry':labourVehicleLabel(type),label,rows.length,
            Number.isFinite(rate)?currency.format(rate):'—',costText(manpowerCost(rows))]
            .map(value=>make('td',value)));
          body.append(line);
        }
        const subtotal = make('tr','');
        const heading = make('th',label+' Total');
        heading.scope = 'row';
        heading.colSpan = 2;
        subtotal.append(heading,...[operationRows.length,'—',costText(manpowerCost(operationRows))]
          .map(value=>make('th',value)));
        body.append(subtotal);
      }
      table.append(header,body);
      scroll.append(table);
      section.append(scroll);
      return section;
    }));
  }

  function updateTotalCost(labour, manpower, labourIncomplete=false) {
    const total = el('combinedTotalCost');
    if (!total) return;
    el('combinedLabourCost').textContent = labour===null?'—':currency.format(labour);
    el('combinedManpowerCost').textContent = manpower.amount===null?'—':currency.format(manpower.amount);
    const amounts = [labour,manpower.amount].filter(amount=>amount!==null);
    const cents = amounts.reduce((sum,amount)=>sum+Math.round(amount*100),0);
    total.textContent = amounts.length ? currency.format(cents/100) : '—';
    const share = el('combinedCostShare');
    share.hidden = amounts.length!==2 || cents<=0;
    if (!share.hidden) {
      const labourShare = 100*Math.round(labour*100)/cents;
      const rounded = Math.round(labourShare*10);
      el('labourCostShare').textContent = 'Labour '+(rounded/10).toFixed(1)+'%';
      el('manpowerCostShare').textContent = 'Manpower '+((1000-rounded)/10).toFixed(1)+'%';
    }
    const coverage = el('combinedCostCoverage');
    coverage.textContent = [labour===null?'Payroll costs unavailable':labourIncomplete?'Some payroll costs unavailable':'',
      manpower.missing ? 'Manpower: '+manpower.missing+' agency operation'+(manpower.missing===1?'':'s')+' without a rate':''].filter(Boolean).join(' · ');
    coverage.hidden = !coverage.textContent;
  }

  function totals(rows) {
    const count = {loading:0,unloading:0};
    const time = {loading:0,unloading:0};
    for (const row of rows) {
      const rowHours = elapsed(row);
      count[row.direction]++;
      time[row.direction] += rowHours;
    }
    updateDepartmentSummary(rows,count,time);
    const metrics = [
      ['loading','Loading vehicles',count.loading.toLocaleString('en-LK'),'Total loading time · '+duration(time.loading)],
      ['unloading','Unloading vehicles',count.unloading.toLocaleString('en-LK'),'Total unloading time · '+duration(time.unloading)],
      ...(role==='payroll_admin'?[['total']]:[])
    ];
    el('metrics').replaceChildren(...metrics.map(([kind,label,value,note]) => {
      const item = make('article','');
      item.className = 'metric metric-'+kind;
      if (kind==='total') {
        item.append(...[
          ['Total Labour Cost','combinedLabourCost'],
          ['Manpower Cost','combinedManpowerCost'],
          ['Total Cost','combinedTotalCost']
        ].map(([title,id])=>{
          const cell = make('div','');
          cell.className = 'metric-total-cell';
          const amount = make('strong','—');
          amount.id = id;
          const heading = make('div',title);
          heading.className = 'metric-card-label';
          cell.append(heading,amount);
          return cell;
        }));
        const share = make('div','');
        share.id = 'combinedCostShare';
        share.hidden = true;
        const legend = make('div','');
        legend.className = 'combined-cost-legend';
        for (const id of ['labourCostShare','manpowerCostShare']) {
          const label = make('span','');
          label.id = id;
          legend.append(label);
        }
        share.append(legend);
        const group = make('div','');
        group.className = 'metric-total-group';
        group.append(item,share);
        return group;
      }
      const amount = make('strong',value);
      const summary = make('div','');
      const heading = make('div',label);
      heading.className = 'metric-card-label';
      summary.className = 'metric-vehicles';
      summary.append(heading,amount,make('span',note));
      item.append(summary);
      if (role==='payroll_admin' && kind!=='total') {
        const labour = make('div','');
        labour.className = 'metric-labour-cost';
        const cost = make('strong','—');
        cost.id = kind+'LabourCost';
        const title = make('div',kind==='loading'?'Loading labour cost':'Unloading labour cost');
        title.className = 'metric-card-label';
        labour.append(title,cost);
        item.append(labour);
      }
      return item;
    }));
    if (role==='payroll_admin') updateTotalCost(null,manpowerCost(rows));
    else el('combinedCostCoverage').hidden = true;
    const byDirection = {loading:new Map(),unloading:new Map()};
    for (const row of rows) {
      const types = byDirection[row.direction];
      const type = row.vehicleType || 'Unclassified';
      if (!types.has(type)) types.set(type,{count:0,time:0});
      const group = types.get(type);
      group.count++;
      group.time += elapsed(row);
    }
    const scale = Math.max(1/60,...Object.values(byDirection).flatMap(groups=>Array.from(groups.values(),group=>group.time/group.count)));
    const categories = [['LRY','#317aa6'],['20GP','#208879'],['40HC','#7861a9'],['INT','#9b7145'],['Unclassified','#5d7594']];

    for (const direction of ['loading','unloading']) {
      const vehicles = count[direction];
      const average = vehicles ? averageVehicleTime(time[direction],vehicles) : '—';
      el(direction+'Summary').replaceChildren(
        make('strong',vehicles.toLocaleString('en-LK')+(vehicles===1?' vehicle':' vehicles')),
        make('span','Avg '+average),
        make('span','Total time '+duration(time[direction]))
      );
      const types = byDirection[direction];
      const chart = categories.filter(([type])=>types.has(type)).map(([type,color])=>[type,types.get(type),color]);
      el(direction+'Chart').replaceChildren(...(chart.length ? chart.map(([type,group,color]) => {
        const item = make('div','');item.className='direction-chart-row';
        const track = make('div','');track.className='hour-track';
        const fill = make('span','');fill.className='hour-fill';fill.setAttribute('aria-hidden','true');
        fill.style.setProperty('--share',group.time/group.count/scale);
        fill.style.setProperty('--vehicle-color',color);
        const meter = make('div','');meter.className='hour-track-meter';meter.append(fill);
        const averageLabel = make('strong','');
        averageLabel.className = 'direction-average-time';
        averageLabel.append(make('span','AVG'),make('span',averageVehicleTime(group.time,group.count)));
        track.append(meter,averageLabel);
        const label = make('span',labourVehicleLabel(type));
        const countBadge = make('span',group.count.toLocaleString('en-LK'));
        countBadge.className = 'direction-vehicle-count';
        countBadge.setAttribute('aria-label',group.count+' vehicles');
        item.append(label,countBadge,track);
        return item;
      }) : [make('p','No operations for these filters.')]));


    }
  }

  const showOperation = row => {
    el('operationTitle').textContent = 'Tally # ' + row.tally;
    const details = [
      ['Customer',row.customer], ['Department',row.account], ['Reference',row.reference],
      ['Operation',row.direction], ['Start · Sri Lanka',row.start.replace('T',' ')],
      ['Finish · Sri Lanka',row.end.replace('T',' ')], ['Vehicle type',labourVehicleLabel(row.vehicleType)],
      ['Vehicle',row.vehicle], ['Container',row.container], ['Agency',row.agent],
      ['Supervisor EPF',row.supervisors.join(', ') || 'No supervisor assigned'],
      ['Tally Clerk EPF',row.clerks.join(', ') || 'No tally clerk assigned'],
      ['Operator EPF',row.operators.join(', ') || 'No operators assigned'],
      ['GTL heads',row.heads], ['Recorded man-hours',row.manHours], ['Shift',row.shift]
    ];
    el('detail').replaceChildren(...details.flatMap(([label,value]) => [make('dt',label),make('dd',value || '—')]));
    el('operation').showModal();
  };

  function render() {
    const query = el('query').value.trim().toLowerCase();
    const account = el('account').value;
    const customer = el('customerFilter').value;
    const agent = el('rateAgent').value;
    const matches = operations.filter(row => (!account || row.account === account) &&
      (!customer || row.customer === customer) &&
      (!manpowerView || Boolean(agent) && row.agent===agent) &&
      (!query || [row.tally,row.customer,row.account,row.reference,row.container,row.vehicle,row.agent,
        ...row.operators,...row.clerks,...row.supervisors].some(value => value.toLowerCase().includes(query))));
    filteredRows = matches;
    if (manpowerView) {
      showManpowerBreakdown(matches,agent);
      const total = manpowerCost(matches);
      el('manpowerReportTotal').textContent = matches.length
        ? 'Recorded manpower cost · '+(total.amount===null?'—':currency.format(total.amount))+
          (total.missing?' · '+total.missing+' without rates':'')
        : '';
    } else {
      totals(matches);
      refreshCrewPayrollScope();
    }
    const first = page * pageSize;
    const visible = matches.slice(first,first + pageSize).map(row => {
      const tr = document.createElement('tr');
      const cell = document.createElement('td');
      const action = make('button',row.tally);
      action.type = 'button';
      action.addEventListener('click',() => showOperation(row));
      cell.append(action);
      const customer = make('td',shortCustomer(row.customer) || '—');
      customer.title = row.customer || '';
      tr.append(cell,make('td',row.account),customer,...[row.direction,labourVehicleLabel(row.vehicleType),row.agent,row.start.replace('T',' ')].map(value=>make('td',value || '—')));
      if (manpowerView) {
        const rate = agencyRate(row);
        tr.append(make('td',Number.isFinite(rate)?currency.format(rate):'—'));
        const labels = ['Tally #','Department','Customer','Operation','Vehicle type','Agency','Start','Cost (LKR)'];
        for (const [index,cell] of [...tr.cells].entries()) cell.dataset.column = labels[index];
      }
      return tr;
    });
    el('rows').replaceChildren(...visible);
    el('matchCount').textContent = matches.length ? (first + 1) + '–' + (first + visible.length) + ' of ' + matches.length + ' operations' : 'No matching operations.';
    el('previous').disabled = page === 0;
    el('next').disabled = first + visible.length >= matches.length;
  }

  const rateDirections = direction => direction==='both'?['loading','unloading']:[direction];

  function currentRateScope(reset=false) {
    const scope = el('rateScope');
    const department = el('account').value;
    const customer = el('customerFilter').value;
    const preferred = department ? customer ? 'customer' : 'department' : 'default';
    scope.options[0].disabled = Boolean(department);
    scope.options[1].disabled = !department;
    scope.options[2].disabled = !department || !customer;
    if (reset || !scope.value || scope.selectedOptions[0]?.disabled) scope.value = preferred;
    const target = {
      department:scope.value==='default'?'':department,
      customer:scope.value==='customer'?customer:''
    };
    const blocked = Boolean(target.department) && !rateScopes;
    el('rateScopeLabel').textContent = blocked
      ? 'Scoped rates are unavailable. Saving is disabled for this selection.'
      : target.department
      ? 'Applies only to '+target.department+(target.customer?' · '+shortCustomer(target.customer):'')+'.'
      : 'Default for accounts without an override. Select a department to edit a scoped rate.';
    el('rateAmount').disabled = blocked || role!=='payroll_admin';
    el('rateForm').querySelector('button[type="submit"]').disabled = blocked || role!=='payroll_admin' || rateSaveInProgress;
    return blocked ? null : target;
  }

  let rateSaveInProgress = false;
  function refreshRateFields(resetScope=false) {
    const agent = el('rateAgent').value;
    const previousType = el('rateVehicle').value;
    const candidates = manpowerView ? agencyScopeRows() : operations;
    const types = [...new Set(candidates.filter(row=>row.agent===agent).map(row=>row.vehicleType).filter(Boolean))].sort();
    el('rateVehicle').replaceChildren(...types.map(type=>new Option(labourVehicleLabel(type),type)));
    if (types.includes(previousType)) el('rateVehicle').value = previousType;
    const vehicleType = el('rateVehicle').value;
    const scope = currentRateScope(resetScope);
    if (!scope) {
      el('rateAmount').value = '';
      return;
    }
    const selected = rateDirections(el('rateDirection').value).map(direction=>rates.get(keys({agent,vehicleType,direction,...scope})));
    el('rateAmount').value = selected.every(rate=>rate===selected[0]) ? selected[0]??'' : '';
  }

  let crewPayrollRequest = 0;
  let crewPayrollData = null;

  function renderCrewPayroll(operations, payroll) {
    const summary = summarisePayrollByRole(operations,payroll);
    const costNumber = new Intl.NumberFormat('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
    const formatCost = value=>value.amount===null?'—':costNumber.format(value.amount);
    function cells(row) {
      const tr = document.createElement('tr');
      const label = make('th',row.label);
      label.scope = 'row';
      tr.append(label,...[row.count,duration(row.day),duration(row.ot),duration(row.day+row.ot),
        formatCost(row.dayCost),formatCost(row.otCost),formatCost(row.cost)].map(value=>make('td',value)));
      return tr;
    }
    const directionCosts = [];
    let incomplete = false;
    for (const [direction,groups] of Object.entries(summary)) {
      const combine = field => {
        const known = groups.filter(row=>row[field].amount!==null);
        return {amount:known.length?known.reduce((sum,row)=>sum+row[field].amount,0):null,
          incomplete:groups.some(row=>row[field].incomplete)};
      };
      const total = {label:'Total',count:groups.reduce((sum,row)=>sum+row.count,0),
        day:groups.reduce((sum,row)=>sum+row.day,0),ot:groups.reduce((sum,row)=>sum+row.ot,0),
        dayCost:combine('dayCost'),otCost:combine('otCost'),cost:combine('cost')};
      el(direction+'PayrollRows').replaceChildren(...groups.map(cells));
      el(direction+'PayrollTotal').replaceChildren(cells(total));
      el(direction+'LabourCost').textContent = total.cost.amount===null?'—':currency.format(total.cost.amount);
      if (total.cost.amount!==null) directionCosts.push(total.cost.amount);
      incomplete ||= total.cost.incomplete;
    }
    const labour = directionCosts.length ? directionCosts.reduce((sum,amount)=>sum+amount,0) : null;
    updateTotalCost(labour,manpowerCost(operations),incomplete);
  }

  function refreshCrewPayrollScope() {
    if (el('crewPayroll').hidden || role!=='payroll_admin') return;
    const department = el('account').value;
    const customer = el('customerFilter').value;
    el('crewPayrollMonth').textContent = [reportMonth,department||'All departments',customer?shortCustomer(customer):'All customers'].join(' · ');
    renderCrewPayroll(filteredRows,crewPayrollData);
  }

  const payrollIssueColumns = ['Month','EPF','Role','Issue','Tally #','Reference No.','Vehicle Registration',
    'Container No.','Department','Customer','Operation','Start'];
  const issueCrewRoles = [['Supervisor','supervisors'],['Tally Clerk','clerks'],['Operator','operators']];
  const normalizeIssueEpf = value=>String(value??'').trim().replace(/^0+(?=\d)/,'');
  let payrollIssueReport = {status:'',rows:[]};

  function collectPayrollIssues(operations, payroll) {
    const people = new Map(payroll.records.map(([epf,person])=>[normalizeIssueEpf(epf),person]));
    const priced = value=>Number.isFinite(value) && value>=0;
    return operations.flatMap(operation=>{
      const issues = [];
      for (const [label,field] of issueCrewRoles) {
        const epfs = labourCrewEpfs(operation[field]??[]);
        for (const epf of epfs) {
          const person = people.get(epf);
          const validRegular = priced(person?.regularPay) || priced(person?.basic) && priced(person?.allowance);
          const reason = !/^[1-9]\d*$/.test(epf) ? 'Invalid EPF number'
            : !people.has(epf) ? 'EPF missing from monthly payroll'
            : !priced(person?.basic) || !validRegular ? 'Payroll pay rate missing' : '';
          if (reason) issues.push({epf,role:label,reason,operation});
        }
      }
      return issues;
    });
  }

  function payrollIssueValues({epf,role,reason,operation}, month) {
    return [month,epf,role,reason,operation.tally,operation.reference,operation.vehicle,
      operation.container,operation.account,operation.customer,operation.direction,operation.start.replace('T',' ')];
  }

  function paintPayrollIssues() {
    const {status,month,rows} = payrollIssueReport;
    el('payrollIssueSummary').textContent = status;
    el('payrollIssueTable').hidden = !rows.length;
    el('downloadPayrollIssues').disabled = !rows.length;
    el('payrollIssueRows').replaceChildren(...rows.map(issue=>{
      const tr = make('tr','');
      tr.append(...payrollIssueValues(issue,month).map(value=>make('td',value||'—')));
      return tr;
    }));
  }

  function setPayrollIssueReport(status, rows=[]) {
    payrollIssueReport = {month:reportMonth,status,rows};
    const operationsWithIssues = new Set(rows.map(issue=>issue.operation.tally)).size;
    el('openPayrollIssues').textContent = operationsWithIssues ? 'Payroll Issues · '+operationsWithIssues : 'Payroll Issues';
    if (el('payrollIssuesDialog').open) paintPayrollIssues();
  }

  const issueTableHeading = make('tr','');
  issueTableHeading.append(...payrollIssueColumns.map(label=>{
    const cell = make('th',label);
    cell.scope = 'col';
    return cell;
  }));
  el('payrollIssueHead').append(issueTableHeading);
  const canReviewPayrollIssues = ()=>role==='payroll_admin' && !manpowerView;
  function updatePayrollIssuesAccess() {
    el('openPayrollIssues').hidden = !canReviewPayrollIssues() || !operations.length;
    if (!canReviewPayrollIssues()) {
      if (el('payrollIssuesDialog').open) el('payrollIssuesDialog').close();
      setPayrollIssueReport('');
      el('payrollIssueRows').replaceChildren();
    }
  }

  function openPayrollIssues() {
    if (!canReviewPayrollIssues() || !operations.length || el('payrollIssuesDialog').open) return;
    el('payrollIssueStatus').textContent = '';
    paintPayrollIssues();
    el('payrollIssuesDialog').showModal();
  }
  el('openPayrollIssues').addEventListener('click',openPayrollIssues);
  el('downloadPayrollIssues').addEventListener('click',async()=>{
    const report = payrollIssueReport;
    if (!canReviewPayrollIssues() || !report.rows.length || report.month!==reportMonth) return;
    const button = el('downloadPayrollIssues');
    const status = el('payrollIssueStatus');
    button.disabled = true;
    status.textContent = 'Preparing Excel…';
    try {
      const data = report.rows.map(issue=>payrollIssueValues(issue,report.month));
      const blob = await writePayrollWorkbook([['Payroll Issues',[payrollIssueColumns,...data]]]);
      if (!canReviewPayrollIssues() || payrollIssueReport!==report) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'GTL-Labour-Payroll-Issues-'+report.month+'.xlsx';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      status.textContent = '';
    } catch (error) {
      status.textContent = 'Excel download failed: '+error.message;
    } finally {
      button.disabled = !payrollIssueReport.rows.length;
    }
  });

  async function loadCrewPayroll() {
    const request = ++crewPayrollRequest;
    el('crewPayroll').hidden = role!=='payroll_admin' || !operations.length;
    if (el('crewPayroll').hidden) return;
    const month = reportMonth;
    setPayrollIssueReport('Checking '+month+' payroll against uploaded operations…');
    if (openRequestedPayrollIssues) {
      openRequestedPayrollIssues = false;
      openPayrollIssues();
    }
    el('crewPayrollStatus').textContent = 'Loading monthly payroll…';
    refreshCrewPayrollScope();
    try {
      const {data,error} = await labourClient.rpc('gtl_monthly_payroll',{payroll_month:month,epfs:[]});
      if (error) throw error;
      if (request!==crewPayrollRequest || role!=='payroll_admin') return;
      crewPayrollData = data;
      refreshCrewPayrollScope();
      if (data?.records?.length) {
        const issues = collectPayrollIssues(operations,data);
        const affected = new Set(issues.map(issue=>issue.operation.tally)).size;
        const unmatched = new Set(issues.filter(issue=>issue.reason==='EPF missing from monthly payroll').map(issue=>issue.epf)).size;
        setPayrollIssueReport(month+' · '+issues.length+' issues · '+affected+' affected operations · '+unmatched+' unmatched EPFs',issues);
      } else {
        setPayrollIssueReport('Monthly payroll was not found for '+month+'.');
      }
      el('crewPayrollStatus').textContent = data?.records?.length
        ? 'Crew counts are distinct within each role. Costs are based on available payroll records.'
        : 'Monthly payroll was not found. Recorded hours are available.';
    } catch {
      if (request===crewPayrollRequest) el('crewPayrollStatus').textContent = 'Monthly payroll could not load. Recorded hours are available.';
    }
  }

  function showMonth(month, rows, nextRates) {
    reportMonth = month;
    rates = nextRates;
    operations = rows.map(row=>({...row,vehicleType:labourVehicleCategory(row.vehicleType),
      supervisors:labourCrewEpfs(row.supervisors??[]),clerks:labourCrewEpfs(row.clerks??[]),
      operators:labourCrewEpfs(row.operators??[])}))
      .sort((a,b)=>b.start.localeCompare(a.start));
    page = 0;
    el('query').value = '';
    el('account').replaceChildren(new Option('All departments',''),
      ...[...new Set(operations.map(row=>row.account))].sort().map(account=>new Option(account)));
    refreshCustomers();
    refreshAgencyOptions();
    el('rateStatus').textContent = role==='payroll_admin'?'':'Shared rates are editable by payroll administrators.';
    refreshRateFields(true);
    for (const id of ['reportFilters','metrics','register','workload']) el(id).hidden = false;
    el('openEfficiency').disabled = !operations.length;
    updatePayrollIssuesAccess();
    render();
  }

  async function openMonth(useLatest = false) {
    const month = selectedMonth('month');
    if (!month) return;
    const version = ++loadVersion;
    const local = localMonths.get(month);
    crewPayrollRequest++;
    crewPayrollData = null;
    setPayrollIssueReport('Checking monthly payroll…');
    el('crewPayroll').hidden = true;
    el('lastUpload').textContent = 'No shared upload loaded for '+month+'.';
    el('sharedStatus').textContent = '';
    showMonth(month,local?.operations??[],local?.rates??new Map());
    try {
      const activeRole = await labourRole();
      if (version!==loadVersion) return;
      role = activeRole;
      if (role!=='payroll_admin') el('combinedCostCoverage').hidden = true;
      updatePayrollIssuesAccess();
      el('saveMonth').hidden = !pending || role!=='payroll_admin';
      if (!role) {
        el('sharedStatus').textContent = local?'Local import preview. Sign in on the dashboard to access shared records.':'Sign in on the dashboard to access shared records, or preview a workbook below.';
        return;
      }
      const shared = await loadLabourMonth(month);
      if (version!==loadVersion) return;
      if (useLatest && !local && !shared.upload) {
        const latest = await labourClient.from('gtl_labour_months').select('month').order('month',{ascending:false}).limit(1).maybeSingle();
        if (latest.error) throw latest.error;
        if (version!==loadVersion) return;
        if (latest.data?.month && latest.data.month!==month) {
          setMonth('month',latest.data.month);
          setMonth('uploadMonth',latest.data.month);
          await openMonth();
          return;
        }
      }
      rateScopes = shared.rateScopes;
      const monthlyRates = new Map(shared.rates.map(row=>[keys({agent:row.agent,vehicleType:row.vehicle_type,direction:row.direction,department:row.department,customer:row.customer}),Number(row.amount)]));
      if (local) local.rates = monthlyRates;
      showMonth(month,local?.operations??shared.upload?.operations??[],monthlyRates);
      if (!manpowerView) void loadCrewPayroll();
      if (shared.upload) {
        const stamp = shared.upload.updated_at ? sriLankaTime.format(new Date(shared.upload.updated_at))+' (Sri Lanka)' : 'Time unavailable';
        el('lastUpload').textContent = 'Saved upload · '+month+' · '+(shared.upload.source_name||'Workbook')+' · '+shared.upload.operations.length+' operations · '+stamp;
      }
      el('sharedStatus').textContent = local||shared.upload?'':'No report found for '+month+'.';
    } catch (error) {
      if (version===loadVersion) el('sharedStatus').textContent = 'Could not load report: '+error.message;
    }
  }

  el('importForm').addEventListener('submit',async event => {
    event.preventDefault();
    const file = el('workbook').files[0];
    const month = selectedMonth('uploadMonth');
    if (!file || !month) return;
    el('importButton').disabled = true;
    el('importStatus').textContent = 'Reading Sheet1…';
    try {
      const [sheet] = await readPayrollWorkbook(file,'Sheet1');
      const result = parseLabourSheet(sheet.rows);
      const rows = result.operations.filter(row=>row.start.slice(0,7)===month);
      pending = rows.length?{month,operations:rows,source_name:file.name}:null;
      el('saveMonth').hidden = !pending || role!=='payroll_admin';
      el('issueList').replaceChildren(...result.issues.map(issue =>
        make('li','Row '+issue.line+(issue.tally?' · Tally '+issue.tally:'')+' · '+issue.reason)));
      el('issues').hidden = !result.issues.length;
      el('issues').open = !rows.length && Boolean(result.issues.length);
      el('importStatus').textContent = month+' · '+rows.length+' accepted · '+(result.operations.length-rows.length)+' from other months · '+result.duplicates+' duplicates skipped · '+result.issues.length+' workbook rows need review';
      if (!rows.length) {
        const workbookMonths = [...new Set(result.operations.map(row=>row.start.slice(0,7)))].sort();
        el('importStatus').textContent += workbookMonths.length
          ? ' · Workbook months: '+workbookMonths.join(', ')+'. Select the matching upload month and retry.'
          : ' · No valid operations found. Review the import issues.';
        return;
      }
      localMonths.set(month,{operations:rows,rates:new Map()});
      setMonth('month',month);
      await openMonth();
      if (pending?.month===month) {
        if (role==='payroll_admin') await savePendingMonth();
        else el('importStatus').textContent += ' · Preview only. Sign in as payroll admin to save.';
      }
    } catch (error) {
      el('importStatus').textContent = 'Import failed: '+error.message;
    } finally {
      el('importButton').disabled = false;
    }
  });

  async function savePendingMonth() {
    if (role!=='payroll_admin' || !pending || el('saveMonth').disabled) return;
    const snapshot = pending;
    el('saveMonth').disabled = true;
    try {
      const table = labourClient.from('gtl_labour_months');
      const existing = await table.select('updated_at').eq('month',snapshot.month).maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data && !confirm('Replace all shared operations for '+snapshot.month+' with this import?')) {
        el('importStatus').textContent += ' · Preview only. The previous shared upload is still saved.';
        return;
      }
      const values = {...snapshot,updated_at:new Date().toISOString()};
      const query = existing.data
        ? table.update(values).eq('month',snapshot.month).eq('updated_at',existing.data.updated_at)
        : table.insert(values);
      const saved = await query.select('month').maybeSingle();
      if (saved.error) throw saved.error;
      if (!saved.data) throw new Error('The shared month changed. Review it and try again.');
      if (pending===snapshot) pending = null;
      localMonths.delete(snapshot.month);
      if (window.parent!==window) {
        window.parent.postMessage({type:'gtl-labour-month-saved',month:snapshot.month},location.origin);
      }
      el('saveMonth').hidden = !pending;
      el('importStatus').textContent = 'Shared month saved · '+snapshot.month+' · '+sriLankaTime.format(new Date(values.updated_at))+' (Sri Lanka)';
      if (selectedMonth('month')===snapshot.month) await openMonth();
    } catch (error) {
      el('importStatus').textContent = 'Could not save: '+error.message;
    } finally {
      el('saveMonth').disabled = false;
    }
  }
  el('saveMonth').addEventListener('click',savePendingMonth);

  el('rateForm').addEventListener('submit',async event => {
    event.preventDefault();
    if (role!=='payroll_admin' || !reportMonth || rateSaveInProgress) return;
    const month = reportMonth;
    const amount = el('rateAmount').valueAsNumber;
    const agent = el('rateAgent').value;
    const vehicleType = el('rateVehicle').value;
    const direction = el('rateDirection').value;
    if (!agent || !vehicleType || !['loading','unloading','both'].includes(direction) || !Number.isFinite(amount) || amount<0) return;
    const scope = currentRateScope();
    if (!scope) return;
    const changes = rateDirections(direction).map(operation=>({
      month,agent,vehicle_type:vehicleType,direction:operation,amount,...(rateScopes?scope:{})
    }));
    rateSaveInProgress = true;
    currentRateScope();
    try {
      const conflict = 'month,agent,vehicle_type,direction'+(rateScopes?',department,customer':'');
      const {error} = await labourClient.from('gtl_labour_agency_rates').upsert(changes,{onConflict:conflict});
      if (error) throw error;
      if (manpowerView && window.parent!==window) {
        window.parent.postMessage({type:'gtl-manpower-rates-saved',month},location.origin);
      }
      if (reportMonth===month) {
        for (const change of changes) rates.set(keys({agent,vehicleType,direction:change.direction,...scope}),amount);
        render();
        const target = scope.department ? scope.department+(scope.customer?' · '+shortCustomer(scope.customer):'') : 'all accounts without an override';
        el('rateStatus').textContent = (direction==='both'?'Loading and Unloading rates saved for ':'Rate saved for ')+target+' · '+month+'.';
      }
    } catch (error) {
      el('rateStatus').textContent = 'Could not save rate: '+error.message;
    } finally {
      rateSaveInProgress = false;
      currentRateScope();
    }
  });
  const costText = value => value===null?'—':currency.format(value);
  const countValues = new WeakMap();
  const formatCount = value=>String(Math.round(value));
  function setCount(node, value, format) {
    node.textContent = value===null?'—':format(value);
    if (Number.isFinite(value)) {
      node.setAttribute('data-count-up','');
      countValues.set(node,{value,format});
    } else {
      node.removeAttribute('data-count-up');
      countValues.delete(node);
    }
    return node;
  }

  function animateCounts(root, milliseconds, isOpen, delay=0) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const entries = [...root.querySelectorAll('[data-count-up]')].map(node=>[node,countValues.get(node)]);
    const start = performance.now()+delay;
    function paint(progress) {
      for (const [node,{value,format}] of entries) {
        node.textContent = format(value*progress);
      }
    }
    paint(0);
    function tick(now) {
      if (!isOpen()) return;
      const progress = Math.max(0,Math.min(1,(now-start)/milliseconds));
      paint(progress);
      if (progress<1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  let hoursPathId = 0;
  function setHoursRing(ring, person, rim=9, diameter=56, includeIdle=false) {
    const hours = includeIdle ? person.monthly : person;
    const segments = [['Day','day',hours?.day??0],['Overtime','ot',hours?.ot??0]];
    if (includeIdle) segments.push(['Idle','idle',person.idle]);
    const total = segments.reduce((sum,[,,value])=>sum+(value??0),0);
    ring.querySelector('.ring-percent')?.remove();
    if (!total) return;

    const width = 100*rim/diameter;
    const radius = 50-width/2;
    const fontSize = width*.76;
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 100 100');
    svg.setAttribute('class','ring-percent');
    svg.setAttribute('role','img');
    const labels = [];
    const captions = [];
    let elapsed = 0;
    for (const [name,kind,hours] of segments) {
      const offset = elapsed/total;
      elapsed += hours??0;
      const fraction = (hours??0)/total;
      const percent = Math.round(100*elapsed/total)-Math.round(100*offset);
      captions.push(name+' '+(hours===null?'unavailable':percent+'%'));
      if (!fraction) continue;
      const arc = document.createElementNS(svg.namespaceURI,'circle');
      arc.setAttribute('class',kind+'-arc');
      arc.setAttribute('cx','50');
      arc.setAttribute('cy','50');
      arc.setAttribute('r',radius);
      arc.setAttribute('fill','none');
      arc.setAttribute('stroke-width',width);
      arc.setAttribute('pathLength','100');
      arc.setAttribute('stroke-dasharray',100*fraction+' '+100*(1-fraction));
      arc.setAttribute('stroke-dashoffset',-100*offset);
      arc.setAttribute('transform','rotate(-90 50 50)');
      svg.append(arc);
      const size = Math.min(fontSize,2*Math.PI*radius*fraction/2.6);
      if (size<5) continue;
      const position = offset+fraction/2;
      const angle = 2*Math.PI*position;
      const half = Math.min(Math.PI*fraction,.55);
      const reversed = position>.25 && position<.75;
      // Upright lettering on the lower arc grows inward from its baseline.
      const baseline = radius+(reversed?1:-1)*size*.36;
      const point = angle => (50+baseline*Math.sin(angle))+' '+(50-baseline*Math.cos(angle));
      const start = point(angle+(reversed?half:-half));
      const end = point(angle+(reversed?-half:half));
      const path = document.createElementNS(svg.namespaceURI,'path');
      path.id = 'hours-arc-'+(++hoursPathId);
      path.setAttribute('d','M '+start+' A '+baseline+' '+baseline+' 0 0 '+(reversed?0:1)+' '+end);
      path.setAttribute('fill','none');

      const text = document.createElementNS(svg.namespaceURI,'text');
      text.setAttribute('font-size',size);
      text.setAttribute('text-anchor','middle');
      const label = document.createElementNS(svg.namespaceURI,'textPath');
      label.setAttribute('href','#'+path.id);
      label.setAttribute('startOffset','50%');
      setCount(label,percent,value=>formatCount(value)+'%');
      text.append(label);
      labels.push(path,text);
    }
    svg.setAttribute('aria-label',captions.join(', '));
    svg.append(...labels);
    ring.append(svg);
  }
  const efficiencyPhotos = new Map();
  const efficiencyTiles = new Map();
  let efficiencyPhotoObserver;
  let efficiencyPeople = new Map();

  async function downloadEmployeePhoto(epf) {
    if (!role || !labourClient) return null;
    try {
      const {data,error} = await labourClient.storage.from('gtl-labour-photos').download(epf);
      return error ? null : data;
    } catch {
      return null;
    }
  }

  function setEfficiencyPhoto(epf, blob) {
    const tiles = efficiencyTiles.get(epf);
    if (!tiles) return;
    const previous = efficiencyPhotos.get(epf)?.url;
    if (previous) URL.revokeObjectURL(previous);
    const url = blob ? URL.createObjectURL(blob) : '';
    efficiencyPhotos.set(epf,{url});
    for (const {image,placeholder} of tiles) {
      placeholder.hidden = false;
      image.hidden = true;
      if (url) image.src = url;
      else image.removeAttribute('src');
    }
  }

  function paintPhoto(blob) {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = blob ? URL.createObjectURL(blob) : '';
    const image = el('employeePhoto');
    image.hidden = !photoUrl;
    if (photoUrl) image.src = photoUrl;
    else image.removeAttribute('src');
    el('employeePlaceholder').hidden = Boolean(photoUrl);
  }

  let idleMode = false;
  let idleDeductions = {};
  const idleDrafts = new Map();
  const idleStorageKey = month=>'gtl-idle-deductions:'+month;
  function loadIdleDeductions() {
    let saved = idleDrafts.get(reportMonth);
    if (!saved) {
      try { saved = JSON.parse(localStorage.getItem(idleStorageKey(reportMonth))); } catch {}
    }
    idleDeductions = Object.fromEntries(labourTrendRoles.map(([field,label])=>{
      const value = saved?.[label];
      const hours = Number.isFinite(value) && value>=0 ? value : 0;
      el('idleAdjustments').elements.namedItem(field).value = hours;
      return [label,hours];
    }));
    el('idleAdjustmentStatus').textContent = '';
  }

  function employeeIdleForRole(person,label) {
    const deduction = idleDeductions[label]??0;
    return {...person,rawIdle:person.idle,deduction,
      idle:person.idle===null?null:Math.max(0,person.idle-deduction)};
  }

  function idleMeter(hours, scale) {
    const meter = make('span','');
    meter.className = 'idle-meter';
    meter.setAttribute('aria-hidden','true');
    const fill = make('span','');
    fill.style.width = (hours===null || !scale ? 0 : 100*hours/scale)+'%';
    meter.append(fill);
    return meter;
  }

  function paintIdleChart(people) {
    const groups = labourTrendRoles.map(([,label])=>{
      const known = people.filter(person=>person.roles.has(label) && person.idle!==null);
      return [label,known.length ? known.reduce((sum,person)=>sum+employeeIdleForRole(person,label).idle,0) : null];
    });
    const scale = Math.max(0,...groups.map(([,hours])=>hours??0));
    el('idleChart').replaceChildren(...groups.map(([label,hours])=>{
      const row = make('div','');
      row.className = 'idle-chart-row';
      const value = setCount(make('strong',''),hours,duration);
      value.className = 'idle-value';
      row.append(make('span',label),idleMeter(hours,scale),value);
      return row;
    }));
  }

  async function openProfile(employee, card) {
    const origin = card.getBoundingClientRect();
    const current = {employee};
    profile = current;
    el('employeeName').textContent = employee.name || 'Employee';
    el('employeeEpf').textContent = 'EPF '+employee.epf+' · '+[...employee.roles].join(' / ');
    const portrait = el('employeePhoto').parentElement;
    setHoursRing(portrait,employee,12,120,idleMode);
    el('employeeTitle').textContent = idleMode?'Idle Hours Profile':'Employee profile';
    el('profileHours').hidden = idleMode;
    setCount(el('profileDay'),employee.day,value=>'Day '+duration(value));
    setCount(el('profileOt'),employee.ot,value=>'Overtime '+duration(value));
    paintPhoto(null);
    const details = idleMode ? [
      ['Payroll hours',employee.payrollHours,duration],['Recorded idle hours',employee.rawIdle,duration],
      ['Monthly role deduction',employee.deduction,duration],['Adjusted idle hours',employee.idle,duration],
      ['Total Loading / Unloading',employee.monthly.loading+employee.monthly.unloading,value=>formatCount(value)+' vehicles'],
      ['Total worked hours',employee.monthlyWorked,duration],
      ['Loading vehicles',employee.monthly.loading,formatCount],['Loading time',employee.monthly.loadingHours,duration],
      ['Unloading vehicles',employee.monthly.unloading,formatCount],['Unloading time',employee.monthly.unloadingHours,duration]
    ] : [
      ['Total work hours',employee.worked,duration],['Day hours',employee.day,duration],['Overtime hours',employee.ot,duration],
      ['Idle / unallocated',employee.idle,duration],
      ['Loading vehicles',employee.loading,formatCount],['Unloading vehicles',employee.unloading,formatCount],
      ['Total vehicles',employee.vehicles,formatCount],['Monthly basic pay',employee.basic,costText],
      ['Day cost',employee.dayCost,costText],['OT cost',employee.otCost,costText],['Labour cost',employee.cost,costText]
    ];
    el('employeeNumbers').replaceChildren(...details.flatMap(([label,value,format])=>[make('dt',label),setCount(make('dd',''),value,format)]));
    el('photoForm').hidden = idleMode || role!=='payroll_admin';
    el('photoFile').value = '';
    el('photoStatus').textContent = '';
    const dialog = el('employee');
    dialog.showModal();
    const profileIsOpen = ()=>profile===current && dialog.open;
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const target = dialog.getBoundingClientRect();
      const x = origin.left + origin.width/2 - target.left - target.width/2;
      const y = origin.top + origin.height/2 - target.top - target.height/2;
      const scale = Math.min(.5,origin.width/target.width);
      dialog.animate([
        {transform:'translate('+x+'px,'+y+'px) scale('+scale+')',opacity:.25},
        {transform:'none',opacity:1}
      ],{duration:340,easing:'cubic-bezier(.2,.75,.25,1)'});
      animateCounts(dialog,200,profileIsOpen,340);
    }
    const data = await downloadEmployeePhoto(employee.epf);
    if (data && profile===current && !current.photoUpdated) paintPhoto(data);
  }

  function clearEfficiencyPhotos() {
    efficiencyPhotoObserver?.disconnect();
    for (const {url} of efficiencyPhotos.values()) if (url) URL.revokeObjectURL(url);
    efficiencyPhotos.clear();
    efficiencyTiles.clear();
  }

  function paintEfficiency(people) {
    clearEfficiencyPhotos();
    efficiencyPeople = new Map(people.map(person=>[person.epf,person]));
    efficiencyPhotoObserver = new IntersectionObserver(entries=>{
      for (const {target,isIntersecting} of entries) {
        if (!isIntersecting) continue;
        efficiencyPhotoObserver?.unobserve(target);
        const epf = target.dataset.epf;
        if (efficiencyPhotos.has(epf) || !role || !labourClient) continue;
        const request = {};
        efficiencyPhotos.set(epf,request);
        void downloadEmployeePhoto(epf).then(blob=>{
          if (efficiencyPhotos.get(epf)===request) setEfficiencyPhoto(epf,blob);
        });
      }
    });
    const groups = [['Supervisor','Supervisors'],['Tally Clerk','Tally Clerks'],['Operator','Operators']];
    el('efficiencyGroups').replaceChildren(...groups.map(([roleName,title])=>{
      const group = make('section','');
      group.className = 'efficiency-group';
      const matchingRole = people.filter(person=>person.roles.has(roleName));
      const workers = idleMode ? matchingRole.map(person=>employeeIdleForRole(person,roleName))
        .filter(person=>person.idle>0).sort((a,b)=>b.idle-a.idle) : matchingRole;
      const bar = make('div','');
      bar.className = 'efficiency-role-bar';
      const heading = make('h3',title);
      const count = make('span',workers.length);
      count.setAttribute('aria-label',workers.length+' employees');
      heading.append(count);
      const search = document.createElement('input');
      search.type = 'search';
      search.inputMode = 'numeric';
      search.autocomplete = 'off';
      search.placeholder = 'Search EPF';
      search.setAttribute('aria-label','Search '+title+' by EPF');
      search.disabled = !workers.length;
      bar.append(heading,search);
      const grid = make('div','');
      grid.className = 'efficiency-tiles';
      const empty = make('p',workers.length?'No matching EPF.':idleMode?'No employees with idle hours.':'No employees in this selection.');
      empty.setAttribute('role','status');
      empty.hidden = Boolean(workers.length);
      grid.append(empty);
      for (const [index,person] of workers.entries()) {
        const card = make('button','');
        card.type = 'button';
        card.className = 'efficiency-card';
        card.dataset.epf = person.epf;
        card.addEventListener('click',()=>{
          const employee = efficiencyPeople.get(person.epf);
          void openProfile(idleMode?employeeIdleForRole(employee,roleName):employee,card);
        });

        const avatar = make('span','');
        avatar.className = 'efficiency-avatar';
        setHoursRing(avatar,person,9,56,idleMode);
        const placeholder = make('span','');
        placeholder.className = 'default-portrait';
        const image = document.createElement('img');
        image.alt = '';
        image.hidden = true;
        image.addEventListener('load',()=>{image.hidden=false;placeholder.hidden=true;});
        image.addEventListener('error',()=>{image.hidden=true;placeholder.hidden=false;});
        avatar.append(placeholder,image);

        const name = make('strong',person.name || 'Employee');
        name.className = 'efficiency-name';
        name.title = name.textContent;
        const epf = make('span','EPF '+person.epf);
        epf.className = 'efficiency-epf';
        const hours = make('span','');
        hours.className = 'efficiency-hours';
        const day = make('span','Day');
        day.className = 'efficiency-day';
        const ot = make('span','OT hrs');
        ot.className = 'efficiency-ot';
        hours.append(day,setCount(make('span',''),person.day,duration),ot,setCount(make('span',''),person.ot,duration));
        const total = setCount(make('strong',''),person.worked,value=>'Total '+duration(value));
        total.className = 'efficiency-total';
        const rank = make('span',index+1);
        rank.className = 'efficiency-rank';
        rank.setAttribute('aria-label','Rank '+(index+1));
        card.append(rank,avatar,name,epf);
        if (idleMode) {
          const value = setCount(make('strong',''),person.idle,amount=>'Idle '+duration(amount));
          value.className = 'idle-value';
          card.append(value);
        } else {
          card.append(hours,total);
        }
        grid.append(card);

        if (!efficiencyTiles.has(person.epf)) efficiencyTiles.set(person.epf,[]);
        efficiencyTiles.get(person.epf).push({image,placeholder,name});
        efficiencyPhotoObserver.observe(card);
      }
      search.addEventListener('input',()=>{
        const epf = search.value.trim().replace(/^0+(?=\d)/,'');
        let matches = 0;
        for (const card of grid.querySelectorAll('.efficiency-card')) {
          card.hidden = !card.dataset.epf.includes(epf);
          if (!card.hidden) matches++;
        }
        count.textContent = matches;
        count.setAttribute('aria-label',matches+' employees');
        empty.hidden = matches>0;
      });
      group.append(bar,grid);
      return group;
    }));
  }

  let trendWeeks = [];
  let costTrendStatus = '';
  function paintLabourTrend(prefix) {
    const isCost = prefix==='labourCostTrend';
    const trendMetric = el(prefix+'Metric');
    const format = isCost ? value=>currency.format(value) : duration;
    const active = trendMetric.querySelector('[aria-pressed="true"]');
    const metric = active.dataset.metric;
    const label = active.textContent;
    const read = role => isCost ? role.cost[metric].amount : role[metric];
    el(prefix+'Legend').replaceChildren(...labourTrendRoles.map(([,name,color],index)=>{
      const series = make('div','');
      series.className = 'labour-trend-series';
      series.style.setProperty('--series-color',color);
      const groups = trendWeeks.map(week=>week.roles[index]);
      const relevant = isCost && groups.some(group=>group.crew) ? groups.filter(group=>group.crew) : groups;
      const amounts = relevant.map(read).filter(value=>value!==null);
      const total = amounts.length ? amounts.reduce((sum,value)=>sum+value,0) : null;
      series.append(make('span',name),setCount(make('strong',''),total,format));
      return series;
    }));
    const chart = el(prefix+'Chart');
    const detail = el(prefix+'Detail');
    const values = trendWeeks.flatMap(week=>week.roles.map(read));
    const partialCost = isCost && trendWeeks.some(week=>week.roles.some(group=>group.cost[metric].missing>0));
    detail.textContent = isCost && costTrendStatus ? costTrendStatus
      : partialCost ? 'Costs use available payroll records. Gaps indicate weeks with no calculable cost.'
      : values.some(value=>value>0) ? 'Hover, tap or focus a point for weekly crew details.'
      : isCost ? 'No labour cost for this selection.' : 'No hours for this selection.';
    chart.replaceChildren();
    if (!trendWeeks.length || (isCost && values.every(value=>value===null))) return;

    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 720 224');
    svg.setAttribute('role','group');
    svg.setAttribute('aria-label',isCost?'Weekly labour cost by role in Sri Lankan rupees.':'Weekly hours by role.');
    function draw(tag, attributes, content='') {
      const node = document.createElementNS(svg.namespaceURI,tag);
      for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
      if (content) node.textContent = content;
      svg.append(node);
      return node;
    }
    const highest = Math.max(4,...values);
    const magnitude = 10**Math.floor(Math.log10(highest/4));
    const step = magnitude*Math.ceil(highest/(4*magnitude));
    const x = index=>70+index*620/Math.max(1,trendWeeks.length-1);
    const y = value=>180-154*value/(4*step);
    draw('text',{x:16,y:15},isCost?'LKR':'Hours');
    for (let tick=0;tick<=4;tick++) {
      const level = tick*step;
      draw('line',{x1:70,x2:690,y1:y(level),y2:y(level),stroke:'#d9e5ed'});
      draw('text',{x:62,y:y(level)+4,'text-anchor':'end'},hourText.format(level));
    }
    for (const [index,week] of trendWeeks.entries()) {
      draw('text',{x:x(index),y:203,'text-anchor':'middle'},week.label);
    }
    draw('text',{x:380,y:219,'text-anchor':'middle'},'Days of the month');

    labourTrendRoles.forEach(([,,color],roleIndex)=>{
      let command = 'M';
      const path = trendWeeks.map((week,index)=>{
        const value = read(week.roles[roleIndex]);
        if (value===null) { command='M'; return ''; }
        const coordinate = command+x(index)+' '+y(value);
        command = 'L';
        return coordinate;
      }).join(' ');
      draw('path',{d:path,fill:'none',stroke:color,'stroke-width':2.5,'stroke-linejoin':'round'});
    });
    trendWeeks.forEach((week,index)=>{
      labourTrendRoles.forEach(([,name,color],roleIndex)=>{
        const group = week.roles[roleIndex];
        const value = read(group);
        if (value===null) return;
        const missing = isCost ? group.cost[metric].missing : 0;
        const coverage = missing ? missing+' crew with incomplete payroll' : format(group.crew ? value/group.crew : 0)+' per person';
        const valueLabel = label+' '+format(value);
        const summary = name+' · Days '+week.label+' · '+valueLabel+
          ' · Active crew '+group.crew+' · '+coverage;
        const point = draw('circle',{cx:x(index),cy:y(value),r:4.5,fill:color,stroke:'#fff','stroke-width':1.4,
          tabindex:0,role:'img','aria-label':summary});
        for (const event of ['pointerenter','focus','click']) {
          point.addEventListener(event,()=>{
            svg.querySelector('[data-selected]')?.removeAttribute('data-selected');
            point.setAttribute('data-selected','');
            detail.replaceChildren(make('strong',name+' · Days '+week.label),
              make('span',valueLabel),
              make('span','Active crew '+group.crew),make('span',coverage));
          });
        }
      });
    });
    chart.append(svg);
  }
  for (const prefix of ['labourCostTrend','labourTrend']) {
    const controls = el(prefix+'Metric');
    controls.addEventListener('click',event=>{
      const button = event.target.closest('button[data-metric]');
      if (!button || button.getAttribute('aria-pressed')==='true') return;
      controls.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed','false');
      button.setAttribute('aria-pressed','true');
      paintLabourTrend(prefix);
    });
  }

  function showIdleMode(enabled) {
    idleMode = enabled;
    const current = el(enabled?'toggleIdleHours':'showEfficiency');
    const previous = el(enabled?'showEfficiency':'toggleIdleHours');
    previous.removeAttribute('aria-current');
    current.setAttribute('aria-current','page');
    el('efficiency').setAttribute('aria-label',enabled?'Idle Hours Analysis':'Labour Efficiency');
    el('idleSummary').hidden = !enabled;
    el('operationsIdleStep').hidden = !enabled;
    el('efficiencyTrends').hidden = enabled;
  }

  function navigateEfficiency(enabled) {
    if (idleMode===enabled) return;
    showIdleMode(enabled);
    const people = [...efficiencyPeople.values()];
    if (idleMode) {
      loadIdleDeductions();
      paintIdleChart(people);
    }
    paintEfficiency(people);
    const version = efficiencyVersion;
    animateCounts(el('efficiency'),200,()=>version===efficiencyVersion);
    el(enabled?'toggleIdleHours':'showEfficiency').focus({preventScroll:true});
  }
  el('showEfficiency').addEventListener('click',()=>navigateEfficiency(false));
  el('toggleIdleHours').addEventListener('click',()=>navigateEfficiency(true));

  el('idleAdjustments').addEventListener('submit',event=>{
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    idleDeductions = Object.fromEntries(labourTrendRoles.map(([field,label])=>[label,form.elements.namedItem(field).valueAsNumber]));
    idleDrafts.set(reportMonth,idleDeductions);
    let message = 'Applied for '+reportMonth+' in this browser.';
    try {
      localStorage.setItem(idleStorageKey(reportMonth),JSON.stringify(idleDeductions));
    } catch {
      message = 'Applied for this session.';
    }
    el('idleAdjustmentStatus').textContent = message;
    const people = [...efficiencyPeople.values()];
    paintIdleChart(people);
    paintEfficiency(people);
    const version = efficiencyVersion;
    animateCounts(el('efficiency'),200,()=>version===efficiencyVersion && idleMode);
  });

  function showEfficiencyHeader(active) {
    el('operationsTitle').hidden = active;
    el('operationsIdleStep').hidden = !active || !idleMode;
    for (const id of ['backToOperations','operationsEfficiencyStep','toggleIdleHours']) {
      el(id).hidden = !active;
    }
  }

  let operationsScroll = 0;
  el('openEfficiency').addEventListener('click',async () => {
    const version = ++efficiencyVersion;
    const month = reportMonth;
    const selected = filteredRows;
    const full = operations;
    showIdleMode(false);
    paintEfficiency(rankLabourEmployees(selected,full,null));
    trendWeeks = summariseLabourWeeks(selected,month);
    costTrendStatus = role && labourClient ? 'Loading monthly payroll…' : 'Sign in to view labour cost.';
    paintLabourTrend('labourCostTrend');
    paintLabourTrend('labourTrend');
    el('efficiencyStatus').textContent = role?'Loading monthly payroll…':'Monthly payroll required for idle hours and labour cost.';
    operationsScroll = window.scrollY;
    el('operationsPage').hidden = true;
    el('efficiency').hidden = false;
    showEfficiencyHeader(true);
    const efficiencyIsOpen = ()=>version===efficiencyVersion;
    animateCounts(el('efficiencyGroups'),200,efficiencyIsOpen);
    animateCounts(el('labourTrendLegend'),200,efficiencyIsOpen);
    window.scrollTo(0,0);
    el('showEfficiency').focus({preventScroll:true});
    if (!role || !labourClient) return;
    try {
      const {data,error} = await labourClient.rpc('gtl_monthly_payroll',{payroll_month:month,epfs:[]});
      if (error) throw error;
      if (version!==efficiencyVersion) return;
      trendWeeks = summariseLabourWeeks(selected,month,data);
      costTrendStatus = data?.records?.length ? '' : 'No payroll records for this month.';
      paintLabourTrend('labourCostTrend');
      animateCounts(el('labourCostTrendLegend'),200,()=>version===efficiencyVersion);
      const people = rankLabourEmployees(selected,full,data);
      for (const person of people) {
        efficiencyPeople.set(person.epf,person);
        for (const {name} of efficiencyTiles.get(person.epf) ?? []) {
          name.textContent = person.name || 'Employee';
          name.title = name.textContent;
        }
      }
      if (idleMode) {
        paintIdleChart(people);
        paintEfficiency(people);
        animateCounts(el('efficiency'),200,()=>version===efficiencyVersion && idleMode);
      }
      el('efficiencyStatus').textContent = data?.records?.length?'':'No payroll records for this month. Idle hours and cost are unavailable.';
    } catch {
      if (version===efficiencyVersion) {
        el('efficiencyStatus').textContent = 'Payroll figures are unavailable for this account or month.';
        costTrendStatus = 'Payroll cost is unavailable.';
        paintLabourTrend('labourCostTrend');
      }
    }
  });
  el('backToOperations').addEventListener('click',()=>{
    efficiencyVersion++;
    clearEfficiencyPhotos();
    efficiencyPeople.clear();
    el('efficiencyGroups').replaceChildren();
    trendWeeks = [];
    el('labourTrendChart').replaceChildren();
    el('efficiency').hidden = true;
    showEfficiencyHeader(false);
    el('operationsPage').hidden = false;
    el('openEfficiency').focus({preventScroll:true});
    window.scrollTo(0,operationsScroll);
  });
  el('employee').addEventListener('close',()=>{profile=null;paintPhoto(null);});
  el('employeePhoto').addEventListener('error',()=>paintPhoto(null));
  el('photoForm').addEventListener('submit',async event => {
    event.preventDefault();
    const current = profile;
    const file = el('photoFile').files[0];
    if (!current || role!=='payroll_admin' || !file) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>5242880) {
      el('photoStatus').textContent = 'Choose a JPEG, PNG or WebP image up to 5 MB.';
      return;
    }
    const submit=event.submitter;
    if (submit) submit.disabled=true;
    try {
      const {error} = await labourClient.storage.from('gtl-labour-photos').upload(current.employee.epf,file,{upsert:true,contentType:file.type});
      if (error) throw error;
      current.photoUpdated = true;
      setEfficiencyPhoto(current.employee.epf,file);
      if (profile===current) {
        paintPhoto(file);
        el('photoStatus').textContent = 'Photo saved.';
      }
    } catch (error) {
      if (profile===current) el('photoStatus').textContent = 'Could not save photo: '+error.message;
    } finally {
      if (submit) submit.disabled=false;
    }
  });
  const localEnglishVoice = () => speech?.getVoices().find(voice=>voice.localService && /^en(?:-|$)/i.test(voice.lang));
  function refreshSpeechControl() {
    const voice = localEnglishVoice();
    el('readDepartmentReport').disabled = !voice;
    el('departmentVoiceStatus').textContent = voice ? '' : 'An on-device English voice is unavailable in this browser.';
  }
  function stopReportSpeech() {
    if (!reportSpeech) return;
    reportSpeech = null;
    speech.cancel();
    el('readDepartmentReport').textContent = 'Listen to summary';
  }
  el('openDepartmentReport').addEventListener('click',() => {
    refreshSpeechControl();
    el('departmentReport').showModal();
  });
  el('readDepartmentReport').addEventListener('click',() => {
    if (reportSpeech) { stopReportSpeech(); return; }
    const voice = localEnglishVoice();
    if (!voice) return;
    const current = new SpeechSynthesisUtterance(departmentSummary.join(' '));
    current.voice = voice;
    current.lang = voice.lang;
    current.rate = .94;
    const finish = () => {
      if (reportSpeech!==current) return;
      reportSpeech = null;
      el('readDepartmentReport').textContent = 'Listen to summary';
    };
    current.onend = finish;
    current.onerror = () => {
      if (reportSpeech!==current) return;
      finish();
      el('departmentVoiceStatus').textContent = 'This browser could not play the summary.';
    };
    reportSpeech = current;
    el('readDepartmentReport').textContent = 'Stop reading';
    speech.speak(current);
  });
  el('departmentReport').addEventListener('close',stopReportSpeech);
  speech?.addEventListener('voiceschanged',refreshSpeechControl);

  for (const id of ['rateAgent','rateVehicle','rateDirection','rateScope']) el(id).addEventListener('change',()=>{
    refreshRateFields();
    if (manpowerView && id==='rateAgent') {
      page = 0;
      render();
    }
  });
  for (const id of ['monthName','monthYear']) {
    el(id).addEventListener('change',()=>{
      const month = selectedMonth('month');
      if (!month) return;
      setMonth('uploadMonth',month);
      void openMonth();
    });
  }
  const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit'}).formatToParts();
  const currentMonth = ['year','month'].map(type=>date.find(part=>part.type===type).value).join('-');
  for (const id of ['month','uploadMonth']) {
    el(id+'Name').replaceChildren(...monthNames.map((name,index)=>new Option(name,String(index+1).padStart(2,'0'))));
    setMonth(id,currentMonth);
  }
  const hasRequestedMonth = /^(?:19|[2-9]\d)\d{2}-(?:0[1-9]|1[0-2])$/.test(requestedMonth??'');
  if (hasRequestedMonth) {
    setMonth('month',requestedMonth);
    setMonth('uploadMonth',requestedMonth);
  }
  void openMonth(!hasRequestedMonth);
  for (const id of ['query','account','customerFilter']) {
    el(id).addEventListener(id === 'query' ? 'input' : 'change',() => {
      if (id==='account') refreshCustomers();
      if (id==='account' || id==='customerFilter') {
        if (manpowerView) refreshAgencyOptions();
        refreshRateFields(true);
      }
      page = 0;
      render();
    });
  }
  el('previous').addEventListener('click',() => {page--; render();});
  el('next').addEventListener('click',() => {page++; render();});
})();
