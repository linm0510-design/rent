const DB_NAME="RentManagerLocalDB", DB_VERSION=1, STORE="ledger";
let db, data={properties:[],tenants:[],leases:[],rules:[],dues:[],transactions:[],logs:[]};
const $=id=>document.getElementById(id), uid=()=>crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2);
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`}, money=n=>"¥"+(Number(n||0)/100).toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2}), yuan=n=>(Number(n||0)/100).toFixed(2);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dateText=s=>s?new Date(s+"T00:00:00").toLocaleDateString("zh-CN"):"—";
function openDB(){return new Promise((resolve,reject)=>{let r=indexedDB.open(DB_NAME,DB_VERSION);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function dbGet(){return new Promise((res,rej)=>{let r=db.transaction(STORE).objectStore(STORE).get("snapshot");r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function dbPut(){return new Promise((res,rej)=>{let tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).put(data,"snapshot");tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error)})}
async function save(action="更新账本"){data.logs.unshift({id:uid(),date:new Date().toISOString(),action});data.logs=data.logs.slice(0,500);await dbPut();renderAll()}
function showPage(id,el){document.querySelectorAll(".page").forEach(x=>x.classList.remove("active"));$(id).classList.add("active");document.querySelectorAll(".tab").forEach(x=>x.classList.remove("active"));(el||document.querySelector(`[data-page="${id}"]`)).classList.add("active");renderAll()}
function openModal(title,html){$("modalTitle").textContent=title;$("modalBody").innerHTML=html;$("modal").classList.add("show")}
function closeModal(){$("modal").classList.remove("show")}
function addMonths(date,months,anchorDay){let d=new Date(date+"T00:00:00"), targetMonth=d.getMonth()+months, y=d.getFullYear()+Math.floor(targetMonth/12), m=((targetMonth%12)+12)%12, day=anchorDay||d.getDate();let last=new Date(y,m+1,0).getDate();return `${y}-${String(m+1).padStart(2,"0")}-${String(Math.min(day,last)).padStart(2,"0")}`}
function fmtDate(d){return d.toISOString().slice(0,10)}
function activeLease(l){return l.status==="active"&&l.startDate<=today()&&l.endDate>=today()}
function receivedFor(dueId){return data.transactions.filter(t=>t.dueId===dueId).reduce((s,t)=>s+t.amount,0)}
function dueState(d){let got=receivedFor(d.id),lease=data.leases.find(l=>l.id===d.leaseId),rule=data.rules.find(r=>r.id===d.ruleId),cycle=Number(rule?.cycle||lease?.cycle||1),amount=d.amountIsCycleTotal?d.amount:d.amount*cycle,remain=amount-got;return {amount,got,remain,status:remain<=0?"paid":got>0?"partial":d.dueDate<today()?"overdue":d.dueDate===today()?"due":"upcoming"}}
function propName(id){return data.properties.find(p=>p.id===id)?.name||"已删除房屋"}
const PROPERTY_COLORS=["#4F86C6","#36A18B","#D58A45","#9A75C8","#D36F78","#6D9B59","#4F9FAE","#B18B55","#7D83B8","#C078A5"];
function pickPropertyColor(){const used=new Set(data.properties.map(p=>p.color).filter(Boolean));const available=PROPERTY_COLORS.filter(c=>!used.has(c));return available.length?available[Math.floor(Math.random()*available.length)]:PROPERTY_COLORS[Math.floor(Math.random()*PROPERTY_COLORS.length)]}
function propertyColor(id){return data.properties.find(p=>p.id===id)?.color||"#4F86C6"}
function genDues(lease,rule){
  let cursor=rule.firstDueDate,anchor=Number(cursor.slice(-2)),cycle=Math.max(1,Number(rule.cycle)||1),end=lease.endDate,guard=0;
  if(rule.effectiveUntil&&rule.effectiveUntil<end)end=rule.effectiveUntil;
  // Lease end and rule end are exclusive boundaries: never create a due on the end date.
  while(cursor<end&&guard++<240){
    if(!data.dues.some(d=>d.leaseId===lease.id&&d.dueDate===cursor&&d.ruleId===rule.id))
      data.dues.push({id:uid(),leaseId:lease.id,ruleId:rule.id,dueDate:cursor,amount:rule.amount,note:""});
    cursor=addMonths(cursor,cycle,anchor);
  }
}
function isDueDateValidForRule(d,rule){
  if(!rule)return true;
  const cycle=Math.max(1,Number(rule.cycle)||1);
  const anchorDate=rule.firstDueDate||rule.effectiveFrom;
  if(!anchorDate)return true;
  // Only later rule versions are restricted by effectiveFrom. The first rule
  // may legitimately contain prepaid dues before the rule was entered.
  const leaseRules=data.rules.filter(r=>r.leaseId===rule.leaseId)
    .sort((a,b)=>(a.firstDueDate||a.effectiveFrom||"").localeCompare(b.firstDueDate||b.effectiveFrom||""));
  const ruleIndex=leaseRules.findIndex(r=>r.id===rule.id);
  const isFirstRule=ruleIndex===0;
  if(!isFirstRule&&rule.effectiveFrom&&d.dueDate<rule.effectiveFrom)return false;
  const nextRule=ruleIndex>=0?leaseRules[ruleIndex+1]:null;
  const effectiveUntil=rule.effectiveUntil||nextRule?.effectiveFrom||nextRule?.firstDueDate;
  if(effectiveUntil&&d.dueDate>=effectiveUntil)return false;
  const lease=data.leases.find(l=>l.id===d.leaseId);if(lease&&d.dueDate>=lease.endDate)return false;
  if(d.dueDate<anchorDate)return false;
  let cursor=anchorDate,guard=0;
  while(cursor<d.dueDate&&guard++<240)cursor=addMonths(cursor,cycle,Number(anchorDate.slice(-2)));
  return cursor===d.dueDate;
}
function rebuildLeaseScheduleFromDate(lease,effectiveDate,cycle,amount){
  const leaseId=lease.id;
  // Snapshot cash receipts attached to schedule rows being replaced.
  const replacedIds=new Set(data.dues
    .filter(d=>d.leaseId===leaseId&&d.dueDate>=effectiveDate)
    .map(d=>d.id));
  const receipts=data.transactions.filter(t=>replacedIds.has(t.dueId));

  // Keep the pre-effective-date ledger exactly as it is; replace every row
  // from the boundary onward, regardless of which historical rule created it.
  data.dues=data.dues.filter(d=>!(d.leaseId===leaseId&&d.dueDate>=effectiveDate));

  // Keep only rule versions that began before the boundary. A rule that began
  // on the boundary is also replaced, which makes repeated same-day edits safe.
  const priorRules=data.rules.filter(r=>r.leaseId===leaseId&&
    (r.effectiveFrom||r.firstDueDate||"")<effectiveDate);
  data.rules=data.rules.filter(r=>r.leaseId!==leaseId||priorRules.includes(r));
  const previousRule=priorRules[priorRules.length-1];
  if(previousRule)previousRule.effectiveUntil=effectiveDate;

  const newRule={id:uid(),leaseId,cycle,amount,firstDueDate:effectiveDate,effectiveFrom:effectiveDate,createdAt:new Date().toISOString()};
  data.rules.push(newRule);
  genDues(lease,newRule);

  const newDues=data.dues.filter(d=>d.leaseId===leaseId&&d.ruleId===newRule.id)
    .sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  const periodEnd=(d)=>newDues.find(x=>x.dueDate>d.dueDate)?.dueDate||lease.endDate;
  for(const tx of receipts){
    let receiptDate=tx.date||effectiveDate;
    if(receiptDate<effectiveDate)receiptDate=effectiveDate;
    let target=newDues.find(d=>d.dueDate<=receiptDate&&receiptDate<periodEnd(d));
    if(!target)target=newDues.find(d=>d.dueDate>=effectiveDate);
    if(target)tx.dueId=target.id;
  }

  // Defensive deduplication: at most one generated due per lease/date.
  const seen=new Set();
  data.dues=data.dues.filter(d=>{
    if(d.leaseId!==leaseId||d.dueDate<effectiveDate)return true;
    const key=d.dueDate;
    if(seen.has(key))return false;
    seen.add(key);return true;
  });
  return newRule;
}
function activeRuleAtDate(leaseId,date){
  return data.rules.filter(r=>r.leaseId===leaseId&&(r.effectiveFrom||r.firstDueDate||"")<=date&&
    (!r.effectiveUntil||date<r.effectiveUntil)).slice(-1)[0]||null;
}
function repairPastDuesFromRuleChanges(){
  let removed=0;
  data.dues=data.dues.filter(d=>{
    const rule=data.rules.find(r=>r.id===d.ruleId);
    if(!rule)return true;
    // Never remove a due record with money received or one explicitly adjusted
    // as a one-off cycle-total amount.
    const hasReceipt=data.transactions.some(t=>t.dueId===d.id);
    if(hasReceipt||d.amountIsCycleTotal)return true;
    if(!isDueDateValidForRule(d,rule)){removed++;return false}
    return true;
  });
  if(removed){
    data.logs.unshift({id:uid(),date:new Date().toISOString(),action:`自动修复付款周期不匹配的应收记录：清理${removed}条未收款错误记录`});
    data.logs=data.logs.slice(0,500);
  }
  return removed;
}
function openPropertyForm(id){let p=data.properties.find(x=>x.id===id)||{};let initialColor=p.color||pickPropertyColor();openModal(id?"编辑房屋":"新增房屋",`<form id="propertyForm"><label>房屋名称 / 地址 *</label><input name="name" required value="${esc(p.name||"")}" placeholder="例如：A区1栋1201室"><div class="form-grid"><div><label>面积（㎡）</label><input name="area" type="number" step="0.1" value="${p.area||""}"></div><div><label>户型</label><input name="layout" value="${esc(p.layout||"")}" placeholder="例如：三室两厅"></div></div><label>房屋标识颜色</label><div class="row"><input name="color" type="color" value="${initialColor}" style="width:76px;height:44px;padding:4px"><span class="sub">不同房屋使用不同颜色，也可以自行调整。</span></div><label>备注</label><textarea name="note">${esc(p.note||"")}</textarea><div class="actions"><button>保存</button>${id?`<button type="button" class="danger" onclick="deleteProperty('${id}')">删除</button>`:""}</div></form>`);
$("propertyForm").onsubmit=async e=>{e.preventDefault();let f=new FormData(e.target),obj={id:id||uid(),name:f.get("name").trim(),area:Number(f.get("area")||0),layout:f.get("layout"),color:f.get("color")||initialColor,note:f.get("note"),updatedAt:new Date().toISOString()};if(id)Object.assign(p,obj);else data.properties.push(obj);closeModal();await save(id?"修改房屋":"新增房屋")}}
function deleteProperty(id){if(data.leases.some(l=>l.propertyId===id)){alert("该房屋已有租约，请先处理租约后再删除。");return}if(confirm("确定删除这套房屋？")){data.properties=data.properties.filter(p=>p.id!==id);closeModal();save("删除房屋")}}
function openLeaseForm(id, presetPropertyId=null){
  if(!data.properties.length){alert("请先新增房屋。");showPage("properties");return}
  let l=data.leases.find(x=>x.id===id)||{};
  let selectedPropertyId=l.propertyId||presetPropertyId||data.properties[0].id;
  openModal(id?"编辑租约":"新增租约",`<form id="leaseForm">
    <label>所属房屋 *</label>
    <select name="propertyId" required>${data.properties.map(p=>`<option value="${p.id}" ${selectedPropertyId===p.id?"selected":""}>${esc(p.name)}</option>`).join("")}</select>
    <label>租客姓名 *</label><input name="tenant" required value="${esc(l.tenantName||"")}">
    <label>联系电话</label><input name="phone" type="tel" value="${esc(l.phone||"")}">
    <div class="form-grid">
      <div><label>租约开始 *</label><input name="startDate" type="date" required value="${l.startDate||today()}"></div>
      <div><label>租约结束 *</label><input name="endDate" type="date" required value="${l.endDate||addMonths(today(),12)}"></div>
      <div><label>每期租金（元）*</label><input name="rent" type="number" min="0.01" step="0.01" required value="${l.rent?yuan(l.rent):""}"></div>
      <div><label>押金（元）</label><input name="deposit" type="number" min="0" step="0.01" value="${l.deposit?yuan(l.deposit):"0"}"></div>
      <div><label>付款周期</label><select name="cycle"><option value="1">每月</option><option value="2">每2个月</option><option value="3">每3个月</option><option value="6">每6个月</option><option value="12">每12个月</option></select></div>
      <div><label>首次应收日期</label><input name="firstDueDate" type="date" required value="${l.firstDueDate||l.startDate||today()}"></div>
    </div>
    ${id?`<label>本次付款规则生效日期</label><input name="effectiveDate" type="date" required value="${today()}"><div class="sub">例如从7月1日起改为每月付款，请选择7月1日。该日期之前的计划完全保留；该日期当天及之后的旧计划全部作废重建。已有收款流水会保留并抵扣新计划。</div>`:""}
    <label>备注</label><textarea name="note">${esc(l.note||"")}</textarea>
    ${id?'<div class="notice">保存修改后：生效日期之前的历史应收保留；生效日期之前的计划完全不变；生效日期当天及之后的计划全部替换。多次修改同一天也只保留最后一套计划；已有收款流水会保留并抵扣新计划。</div>':""}
    <div class="actions"><button>${id?"保存租约修改":"保存租约并生成应收"}</button>${id?`<button type="button" class="danger" onclick="deleteLease('${id}')">删除租约</button>`:""}</div>
  </form>`);
  $("leaseForm").elements.cycle.value=String(l.cycle||1);
  $("leaseForm").onsubmit=async e=>{
    e.preventDefault();
    let f=new FormData(e.target), start=f.get("startDate"), end=f.get("endDate"),
      firstDue=f.get("firstDueDate")||start, cycle=Number(f.get("cycle")),
      effectiveDate=f.get("effectiveDate")||today(),
      rent=Math.round(Number(f.get("rent"))*100);
    if(end<start){alert("租约结束日期不能早于开始日期");return}
    if(id&&(effectiveDate<start||effectiveDate>=end)){alert("付款规则生效日期必须在租约开始日期（含）和结束日期（不含）之间");return}
    
    if(!Number.isFinite(rent)||rent<=0){alert("请输入有效的租金金额");return}
    const obj={propertyId:f.get("propertyId"),tenantName:f.get("tenant").trim(),phone:f.get("phone"),
      startDate:start,endDate:end,rent,deposit:Math.round(Number(f.get("deposit")||0)*100),
      cycle,firstDueDate:firstDue,note:f.get("note"),status:"active"};
    if(id){
      let old=data.leases.find(x=>x.id===id);
      if(!old){alert("找不到这份租约，可能已被删除。");return}
      const activeRule=activeRuleAtDate(id,effectiveDate);
      const financialChanged=!activeRule||Number(activeRule.cycle)!==cycle||
        Number(activeRule.amount)!==rent||old.startDate!==start||old.endDate!==end;
      Object.assign(old,obj);
      if(financialChanged){
        rebuildLeaseScheduleFromDate(old,effectiveDate,cycle,rent);
        repairPastDuesFromRuleChanges();
      }      closeModal();await save("修改租约及付款规则");return;
    }
    const objNew={id:uid(),...obj};
    data.leases.push(objNew);
    const rule={id:uid(),leaseId:objNew.id,cycle,amount:rent,firstDueDate:firstDue,effectiveFrom:firstDue,createdAt:new Date().toISOString()};
    data.rules.push(rule);genDues(objNew,rule);
    closeModal();await save("新增租约");
  };
}
function deleteLease(id){
  const lease=data.leases.find(l=>l.id===id);
  if(!lease)return;
  const dues=data.dues.filter(d=>d.leaseId===id);
  const dueIds=new Set(dues.map(d=>d.id));
  const txCount=data.transactions.filter(t=>dueIds.has(t.dueId)).length;
  const message=`确定删除租客「${lease.tenantName}」的这份租约？\n\n将同时删除：${dues.length} 条应收记录、${txCount} 笔收款流水及相关付款规则。\n\n此操作无法撤销。若只是提前退租或到期不续租，建议取消并修改合同结束日期，以保留历史。`;
  if(!confirm(message))return;
  data.transactions=data.transactions.filter(t=>!dueIds.has(t.dueId));
  data.dues=data.dues.filter(d=>d.leaseId!==id);
  data.rules=data.rules.filter(r=>r.leaseId!==id);
  data.leases=data.leases.filter(l=>l.id!==id);
  closeModal();save("删除租约及关联记录");
}
function openPaymentForm(dueId){let due=data.dues.find(d=>d.id===dueId);let open=data.dues.filter(d=>dueState(d).remain>0);if(!open.length){alert("目前没有待收款项。");return}openModal("登记收款",`<form id="payForm"><label>对应应收款 *</label><select name="dueId">${open.map(d=>`<option value="${d.id}" ${d.id===dueId?"selected":""}>${esc(propName(data.leases.find(l=>l.id===d.leaseId)?.propertyId))} · ${esc(data.leases.find(l=>l.id===d.leaseId)?.tenantName||"")} · ${dateText(d.dueDate)} · 剩余 ${money(dueState(d).remain)}</option>`).join("")}</select><label>本次到账金额（元）*</label><input name="amount" type="number" min="0.01" step="0.01" required><label>到账日期</label><input name="date" type="date" value="${today()}"><label>备注</label><textarea name="note"></textarea><div class="actions"><button>确认收款</button></div></form>`);
$("payForm").onsubmit=async e=>{e.preventDefault();let f=new FormData(e.target),amt=Math.round(Number(f.get("amount"))*100);if(amt<=0)return;data.transactions.push({id:uid(),dueId:f.get("dueId"),amount:amt,date:f.get("date"),note:f.get("note")});closeModal();await save("登记收款")}}
function adjustDue(id){let d=data.dues.find(x=>x.id===id);openModal("临时调整本期应收",`<form id="adjustForm"><label>新的应收日期</label><input name="date" type="date" value="${d.dueDate}"><label>新的应收金额（元）</label><input name="amount" type="number" min="0.01" step="0.01" value="${yuan(dueState(d).amount)}"><label>备注</label><textarea name="note">${esc(d.note||"")}</textarea><div class="actions"><button>保存本期调整</button></div></form>`);$("adjustForm").onsubmit=async e=>{e.preventDefault();let f=new FormData(e.target);d.dueDate=f.get("date");d.amount=Math.round(Number(f.get("amount"))*100);d.amountIsCycleTotal=true;d.manualAdjustment=true;d.note=f.get("note");closeModal();await save("临时调整应收")}}
function renderHome(){let now=today(),month=now.slice(0,7),dues=data.dues.filter(d=>d.dueDate.startsWith(month)),tx=data.transactions.filter(t=>t.date.startsWith(month));$("sProperties").textContent=data.properties.length;$("sLeases").textContent=data.leases.filter(activeLease).length;$("sDue").textContent=money(dues.reduce((sum,d)=>sum+dueState(d).amount,0));$("sReceived").textContent=money(tx.reduce((s,t)=>s+t.amount,0));
let pending=data.dues.map(d=>({d,...dueState(d)})).filter(x=>x.remain>0).sort((a,b)=>a.d.dueDate.localeCompare(b.d.dueDate)).slice(0,8);
$("homeReminders").innerHTML=pending.length?pending.map(x=>`<div class="card property-card" style="--property-accent:${esc(propertyColor(data.leases.find(l=>l.id===x.d.leaseId)?.propertyId))}"><div class="row"><div><div class="title" style="color:${esc(propertyColor(data.leases.find(l=>l.id===x.d.leaseId)?.propertyId))}">${esc(propName(data.leases.find(l=>l.id===x.d.leaseId)?.propertyId))}</div><div class="sub">${esc(data.leases.find(l=>l.id===x.d.leaseId)?.tenantName||"")} · 应收 ${dateText(x.d.dueDate)}</div></div><span class="badge ${x.status==="overdue"?"danger":x.status==="due"?"warn":""}">${x.status==="overdue"?"逾期":x.status==="due"?"今日到期":"待收"}</span></div><div class="row listline"><b>剩余 ${money(x.remain)}</b><button class="small" onclick="openPaymentForm('${x.d.id}')">登记收款</button></div></div>`).join(""):`<div class="empty">目前没有待收款项</div>`;
let recent=[...data.transactions].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);$("recentTransactions").innerHTML=recent.length?recent.map(t=>{let d=data.dues.find(x=>x.id===t.dueId),l=data.leases.find(x=>x.id===d?.leaseId);return `<div class="card"><div class="row"><div><b>${esc(l?.tenantName||"租客")}</b><div class="sub"><span style="color:${esc(propertyColor(l?.propertyId))};font-weight:700">${esc(propName(l?.propertyId))}</span> · ${dateText(t.date)}</div></div><b class="money">${money(t.amount)}</b></div></div>`}).join(""):`<div class="empty">暂无收款记录</div>`}
function renderProperties(){$("propertyList").innerHTML=data.properties.length?data.properties.map(p=>{let ls=data.leases.filter(l=>l.propertyId===p.id);return `<div class="card property-card" style="--property-accent:${esc(p.color||"#4F86C6")}"><div class="row"><div class="title" style="color:${esc(p.color||"#4F86C6")}">${esc(p.name)}</div><span class="badge">${ls.some(activeLease)?"出租中":"暂无有效租约"}</span></div><div class="sub">${p.area?esc(p.area)+"㎡ · ":""}${esc(p.layout||"未填写户型")} · ${ls.length}份租约</div>${p.note?`<div class="sub">${esc(p.note)}</div>`:""}<div class="actions"><button class="secondary small" onclick="openPropertyForm('${p.id}')">编辑</button><button class="secondary small" onclick="openLeaseForm(null, '${p.id}')">新增租约</button></div></div>`}).join(""):`<div class="empty">还没有房屋，点击右上角新增第一套房屋。</div>`}
function renderLeases(){$("leaseList").innerHTML=data.leases.length?data.leases.map(l=>`<div class="card property-card" style="--property-accent:${esc(propertyColor(l.propertyId))}"><div class="row"><div class="title" style="color:${esc(propertyColor(l.propertyId))}">${esc(propName(l.propertyId))}</div><span class="badge ${activeLease(l)?"":"warn"}">${activeLease(l)?"生效中":"非当前租约"}</span></div><div class="sub">租客：${esc(l.tenantName)} · ${dateText(l.startDate)} 至 ${dateText(l.endDate)}</div><div class="row listline"><div><b>月租金 ${money(l.rent)}</b><div class="sub">每${l.cycle===1?"月":l.cycle+"个月"}应收 ${money(l.rent*l.cycle)} · 押金 ${money(l.deposit)}</div></div><button class="secondary small" onclick="openLeaseForm('${l.id}')">编辑</button></div></div>`).join(""):`<div class="empty">还没有租约。请先新增房屋，再建立租约。</div>`}
function renderPayments(){let pf=$("paymentFilter")?.value||"all",prop=$("paymentPropertyFilter");if(prop){let old=prop.value;prop.innerHTML='<option value="all">全部房屋</option>'+data.properties.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join("");prop.value=[...prop.options].some(o=>o.value===old)?old:"all"}
let arr=data.dues.map(d=>({d,...dueState(d)})).filter(x=>{let l=data.leases.find(z=>z.id===x.d.leaseId);return (pf==="all"||(pf==="unpaid"&&x.remain>0)||(pf==="paid"&&x.remain<=0)||(pf==="overdue"&&x.status==="overdue"))&&(!prop||prop.value==="all"||l?.propertyId===prop.value)}).sort((a,b)=>a.d.dueDate.localeCompare(b.d.dueDate));
$("paymentList").innerHTML=arr.length?arr.map(x=>{let l=data.leases.find(z=>z.id===x.d.leaseId);return `<div class="card property-card" style="--property-accent:${esc(propertyColor(l?.propertyId))}"><div class="row"><div class="title" style="color:${esc(propertyColor(l?.propertyId))}">${esc(propName(l?.propertyId))}</div><span class="badge ${x.status==="overdue"?"danger":x.status==="paid"?"":"warn"}">${x.status==="paid"?"已结清":x.status==="partial"?"部分收款":x.status==="overdue"?"逾期":x.status==="due"?"今日到期":"待收"}</span></div><div class="sub">租客：${esc(l?.tenantName||"租约")} · 应收日期 ${dateText(x.d.dueDate)}</div><div class="row listline"><div><b>应收 ${money(x.amount)}</b><div class="sub">已收 ${money(x.got)} · 剩余 ${money(Math.max(0,x.remain))}</div></div><div class="actions">${x.remain>0?`<button class="small" onclick="openPaymentForm('${x.d.id}')">收款</button>`:""}<button class="secondary small" onclick="adjustDue('${x.d.id}')">调整</button></div></div></div>`}).join(""):`<div class="empty">没有符合条件的应收记录。新增租约后会自动生成付款计划。</div>`}
function renderAll(){renderHome();renderProperties();renderLeases();renderPayments();$("storageState").textContent="本机保存"}
function download(name,content,type){let blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function exportBackup(){let payload={app:"RentManagerLocal",version:1,exportedAt:new Date().toISOString(),data};download("收租宝本地备份_"+today()+".json",JSON.stringify(payload,null,2),"application/json")}
async function importBackup(e){let file=e.target.files[0];if(!file)return;try{let p=JSON.parse(await file.text());if(p.app!=="RentManagerLocal"||!p.data||!Array.isArray(p.data.properties)||!Array.isArray(p.data.leases))throw Error("备份文件格式不正确");if(!confirm("导入将覆盖当前手机的账本数据，建议先导出当前备份。确定继续？"))return;data=p.data;await dbPut();renderAll();alert("备份恢复成功")}catch(err){alert("导入失败："+err.message)}finally{e.target.value=""}}
function csvCell(v){return '"'+String(v??"").replace(/"/g,'""')+'"'}
function exportCSV(kind){let rows=[],name=kind; if(kind==="properties"){rows=[["房屋","面积㎡","户型","备注"],...data.properties.map(p=>[p.name,p.area,p.layout,p.note])];name="房屋汇总"}if(kind==="leases"){rows=[["房屋","租客","电话","开始日期","结束日期","每期租金元","押金元","周期（月）"],...data.leases.map(l=>[propName(l.propertyId),l.tenantName,l.phone,l.startDate,l.endDate,yuan(l.rent),yuan(l.deposit),l.cycle])];name="租约明细"}if(kind==="dues"){rows=[["房屋","租客","应收日期","本期应收元","已收元","剩余元","备注"],...data.dues.map(d=>{let l=data.leases.find(x=>x.id===d.leaseId),s=dueState(d);return [propName(l?.propertyId),l?.tenantName,d.dueDate,yuan(s.amount),yuan(s.got),yuan(Math.max(0,s.remain)),d.note]})];name="应收明细"}if(kind==="transactions"){rows=[["房屋","租客","到账日期","到账金额元","备注"],...data.transactions.map(t=>{let d=data.dues.find(x=>x.id===t.dueId),l=data.leases.find(x=>x.id===d?.leaseId);return [propName(l?.propertyId),l?.tenantName,t.date,yuan(t.amount),t.note]})];name="收款流水"}download(name+"_"+today()+".csv","\ufeff"+rows.map(r=>r.map(csvCell).join(",")).join("\r\n"),"text/csv;charset=utf-8")}
async function resetData(){if(!confirm("确定清空本机全部房屋、租约、应收和收款数据？此操作无法撤销。"))return;data={properties:[],tenants:[],leases:[],rules:[],dues:[],transactions:[],logs:[]};await dbPut();renderAll();alert("本机账本已清空")}
async function init(){try{db=await openDB();let saved=await dbGet();if(saved)data=saved;else await dbPut();let colorsAssigned=false;data.properties.forEach(p=>{if(!p.color){p.color=pickPropertyColor();colorsAssigned=true}});const repaired=repairPastDuesFromRuleChanges();if(repaired||colorsAssigned)await dbPut();renderAll();if("serviceWorker"in navigator&&location.protocol.startsWith("http"))navigator.serviceWorker.register("./sw.js").catch(()=>{})}catch(e){alert("本地数据库初始化失败："+e.message)}}
init();