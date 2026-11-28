const payrollConnection=[
  'https://grwpirvruekocuydrjhn.supabase.co',
  'sb_publishable_4CS6L84JSXxjm1TPUJWbCQ_ZwUwjzTm',
];
const labourClient = window.supabase?.createClient(...payrollConnection, {
  auth:{storageKey:'gtl-payroll-auth',storage:{
    getItem:key=>sessionStorage.getItem(key)??localStorage.getItem(key),
    setItem:(key,value)=>(localStorage.getItem('gtl-staff-remember')==='0'?sessionStorage:localStorage).setItem(key,value),
    removeItem:key=>{sessionStorage.removeItem(key);localStorage.removeItem(key);}
  },detectSessionInUrl:false}
});

async function labourRole() {
  if (!labourClient) return '';
  const { data:{session} } = await labourClient.auth.getSession();
  if (!session) return '';
  let { data, error } = await labourClient.rpc('gtl_labour_report_role');
  if (error?.code === 'PGRST202') ({ data, error } = await labourClient.rpc('gtl_dashboard_role'));
  if (error) throw error;
  return ['management','payroll_admin'].includes(data) ? data : '';
}

async function loadLabourRates(month) {
  const table = labourClient.from('gtl_labour_agency_rates');
  const columns = 'agent,vehicle_type,direction,amount';
  const scoped = await table.select(columns+',department,customer').eq('month',month);
  if (['42703','PGRST204'].includes(scoped.error?.code)) {
    const legacy = await table.select(columns).eq('month',month);
    if (legacy.error) throw legacy.error;
    return {rates:legacy.data,rateScopes:false};
  }
  if (scoped.error) throw scoped.error;
  return {rates:scoped.data,rateScopes:true};
}

async function loadLabourMonth(month) {
  const [upload, rateData] = await Promise.all([
    labourClient.from('gtl_labour_months').select('operations,updated_at,source_name').eq('month',month).maybeSingle(),
    loadLabourRates(month)
  ]);
  if (upload.error) throw upload.error;
  return {upload:upload.data,...rateData};
}
