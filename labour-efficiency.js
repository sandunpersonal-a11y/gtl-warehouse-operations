'use strict';

const labourAgencyRateKey = ({agent,vehicleType,direction,department='',customer=''}) =>
  JSON.stringify([agent,vehicleType,direction,department??'',customer??'']);

function resolveLabourAgencyRate(rates, row) {
  const lookup = (department,customer)=>rates.get(labourAgencyRateKey({...row,department,customer}));
  return lookup(row.account,row.customer) ?? lookup(row.account,'') ?? lookup('','');
}

function summariseLabourEmployees(operations) {
  const employees = new Map();
  for (const row of operations) {
    const people = new Map();
    for (const [role, ids] of [['Supervisor',row.supervisors],['Tally Clerk',row.clerks],['Operator',row.operators]]) {
      for (const id of ids) {
        const epf = id.replace(/^0+(?=\d)/,'');
        if (/^[1-9]\d*$/.test(epf) && !people.has(epf)) people.set(epf,role);
      }
    }
    for (const [epf, role] of people) {
      if (!employees.has(epf)) employees.set(epf,{epf,roles:new Set(),loading:0,unloading:0,intervals:[],loadingIntervals:[],unloadingIntervals:[]});
      const employee = employees.get(epf);
      employee.roles.add(role);
      employee[row.direction]++;
      const interval = [Date.parse(row.start+'Z'),Date.parse(row.end+'Z')];
      employee.intervals.push(interval);
      employee[row.direction+'Intervals'].push(interval);
    }
  }
  const day = 86400000;
  const hour = 3600000;
  function mergeIntervals(intervals) {
    const merged = [];
    for (const [start,end] of intervals.sort(([a],[b])=>a-b)) {
      const last = merged.at(-1);
      if (last && start<=last[1]) last[1] = Math.max(last[1],end);
      else merged.push([start,end]);
    }
    return merged;
  }
  for (const employee of employees.values()) {
    let work = 0;
    let regular = 0;
    for (const [start,end] of mergeIntervals(employee.intervals)) {
      work += end-start;
      for (let date=Math.floor(start/day)*day;date<end;date+=day) {
        regular += Math.max(0,Math.min(end,date+17*hour)-Math.max(start,date+8*hour));
      }
    }
    employee.day = regular/hour;
    employee.ot = (work-regular)/hour;
    for (const direction of ['loading','unloading']) {
      employee[direction+'Hours'] = mergeIntervals(employee[direction+'Intervals'])
        .reduce((total,[start,end])=>total+(end-start)/hour,0);
    }
  }
  return employees;
}

function rankLabourEmployees(filtered, monthRows, payroll) {
  const people = summariseLabourEmployees(filtered);
  const full = filtered === monthRows ? people : summariseLabourEmployees(monthRows);
  const records = new Map((payroll?.records ?? []).map(([epf,person])=>[String(epf).replace(/^0+(?=\d)/,''),person]));
  const paid = Number(payroll?.hours);
  const valid = value => Number.isFinite(value) && value>=0;
  return [...people.values()].map(employee => {
    const person = records.get(employee.epf);
    const basic = person?.basic;
    const regular = valid(person?.regularPay)?person.regularPay:valid(basic)&&valid(person?.allowance)?basic+person.allowance:null;
    const dayCost = employee.day===0?0:regular!==null&&paid>0?employee.day*regular/paid:null;
    const otCost = employee.ot===0?0:valid(basic)?employee.ot*basic/200*1.5:null;
    const monthly = full.get(employee.epf);
    const payrollHours = person && paid>0 && Number.isFinite(paid) ? paid : null;
    return {...employee,name:person?.name??'',basic:valid(basic)?basic:null,dayCost,otCost,worked:employee.day+employee.ot,
      monthly,monthlyWorked:(monthly?.day??0)+(monthly?.ot??0),payrollHours,
      idle:payrollHours===null?null:Math.max(0,payrollHours-(monthly?.day??0)),
      vehicles:employee.loading+employee.unloading,cost:dayCost===null||otCost===null?null:dayCost+otCost};
  }).sort((a,b)=>b.worked-a.worked||b.vehicles-a.vehicles||a.epf.localeCompare(b.epf,undefined,{numeric:true}));
}


function summarisePayrollByRole(operations, payroll) {
  const roles = [['supervisors','Supervisor'],['clerks','Tally Clerk'],['operators','Operator']];
  function sumCost(people, key) {
    const known = people.filter(person=>person[key]!==null);
    return {amount:known.length ? known.reduce((sum,person)=>sum+person[key],0) : null,
      incomplete:known.length!==people.length};
  }
  return Object.fromEntries(['unloading','loading'].map(direction=>{
    const visits = operations.filter(row=>row.direction===direction);
    const groups = roles.map(([field,label])=>{
      const rows = visits.map(row=>({...row,supervisors:field==='supervisors'?row.supervisors:[],
        clerks:field==='clerks'?row.clerks:[],operators:field==='operators'?row.operators:[]}));
      const people = rankLabourEmployees(rows,rows,payroll);
      const day = people.reduce((sum,person)=>sum+person.day,0);
      const ot = people.reduce((sum,person)=>sum+person.ot,0);
      const dayCost = sumCost(people,'dayCost');
      const otCost = sumCost(people,'otCost');
      const cost = {amount:dayCost.amount===null && otCost.amount===null ? null : (dayCost.amount??0)+(otCost.amount??0),
        incomplete:dayCost.incomplete || otCost.incomplete};
      return {label,count:people.length,day,ot,dayCost,otCost,cost};
    });
    return [direction,groups];
  }));
}

const labourTrendRoles = [
  ['supervisors','Supervisor','#087B83'],
  ['clerks','Tally Clerk','#5266ad'],
  ['operators','Operator','#a46522']
];

function summariseLabourWeeks(operations, month, payroll=null) {
  const first = Date.parse(month+'-01T00:00:00Z');
  if (!Number.isFinite(first)) return [];
  const date = new Date(first);
  const monthEnd = Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1);
  const day = 86400000;
  const intervals = operations.map(row=>[row,Date.parse(row.start+'Z'),Date.parse(row.end+'Z')]);
  const weeks = [];
  for (let start=first;start<monthEnd;start+=7*day) {
    const end = Math.min(start+7*day,monthEnd);
    const rows = intervals.filter(([,from,to])=>from<end && to>start).map(([row,from,to])=>({
      ...row,start:new Date(Math.max(start,from)).toISOString().slice(0,-1),
      end:new Date(Math.min(end,to)).toISOString().slice(0,-1)
    }));
    const roles = labourTrendRoles.map(([field])=>{
      const assignments = rows.map(row=>({...row,supervisors:[],clerks:[],operators:[],[field]:row[field]}));
      const crew = rankLabourEmployees(assignments,assignments,payroll);
      const sum = field => crew.reduce((total,person)=>total+person[field],0);
      function cost(fields) {
        const amounts = crew.flatMap(person=>fields.filter(field=>person[field==='dayCost'?'day':'ot']>0).map(field=>person[field]));
        const known = amounts.filter(value=>value!==null);
        const missing = crew.filter(person=>fields.some(field=>person[field]===null)).length;
        const amount = payroll?.records?.length && (known.length || !amounts.length)
          ? known.reduce((total,value)=>total+value,0) : null;
        return {amount,missing};
      }
      return {day:sum('day'),ot:sum('ot'),total:sum('worked'),crew:crew.length,
        cost:{day:cost(['dayCost']),ot:cost(['otCost']),total:cost(['dayCost','otCost'])}};
    });
    weeks.push({label:(1+(start-first)/day)+'–'+(end-first)/day,roles});
  }
  return weeks;
}
