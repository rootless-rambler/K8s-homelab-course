/* Course site runtime. The page HTML is pre-rendered by build.py; this script
   draws the diagrams, tracks progress in localStorage, routes #views and runs
   the quizzes, copy buttons and the CKA practice timer. */
{
const DATA = JSON.parse(document.getElementById('course-data').textContent);

/* ---------- diagrams ---------- */
const mk = id => `<defs><marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 10 5 0 10z" fill="#8fb3ff"/></marker></defs>`;
const box = (x,y,w,h,t,sub,f) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${f||'#13306e'}" stroke="#8fb3ff" stroke-width="1.5"/><text x="${x+12}" y="${y+(sub?22:h/2+5)}" fill="#fff" font-size="14" font-weight="700">${t}</text>${sub?`<text x="${x+12}" y="${y+40}" fill="#cdd8f5" font-size="12">${sub}</text>`:''}`;
const pod = (x,y,lab,f) => `<rect x="${x}" y="${y}" width="78" height="54" rx="10" fill="${f||'#fff'}"/><rect x="${x+10}" y="${y+12}" width="22" height="16" rx="3" fill="#8fb3ff"/><rect x="${x+38}" y="${y+12}" width="22" height="16" rx="3" fill="#8fb3ff" opacity=".6"/><text x="${x+10}" y="${y+45}" fill="#0b1f4b" font-size="12" font-weight="700">${lab}</text>`;
const arrow = (d,m,dash) => `<path d="${d}" fill="none" stroke="#8fb3ff" stroke-width="2" ${dash?'stroke-dasharray="5 5"':''} marker-end="url(#${m})"/>`;

const ART = {
 p1: `<svg viewBox="0 0 520 360" role="img" aria-label="Ingress routes to a Service, which selects Pods made by a Deployment; ConfigMap, Secret and PVC feed the Pods">${mk('m1')}
  ${box(10,20,150,52,'Ingress','web.lab → /')}
  ${box(200,20,150,52,'Service web','selector app=web')}
  ${arrow('M160 46H196','m1')}
  <rect x="180" y="110" width="330" height="138" rx="12" fill="none" stroke="#8fb3ff" stroke-dasharray="6 5"/>
  <text x="194" y="134" fill="#fff" font-size="13" font-weight="700">Deployment web → ReplicaSet (3 replicas)</text>
  ${pod(196,160,'pod')}${pod(304,160,'pod')}${pod(412,160,'pod')}
  ${arrow('M275 72V156','m1')}${arrow('M290 72C320 110 380 120 400 156','m1')}${arrow('M260 72C240 110 236 130 236 156','m1')}
  ${box(10,140,140,44,'ConfigMap')}${box(10,200,140,44,'Secret')}
  ${arrow('M150 162H192','m1',1)}${arrow('M150 222H192','m1',1)}
  ${box(196,286,200,54,'PVC data','local-path PersistentVolume','#e0115f')}
  ${arrow('M235 214V282','m1')}
 </svg>`,
 p3: `<svg viewBox="0 0 520 360" role="img" aria-label="Rocky host with a control plane VM running apiserver, etcd, scheduler and controller-manager, and two worker VMs">${mk('m3')}
  <rect x="4" y="4" width="512" height="352" rx="14" fill="none" stroke="#8fb3ff" stroke-opacity=".5"/>
  <text x="20" y="30" fill="#cdd8f5" font-size="13">Rocky Linux host · KVM/libvirt</text>
  <rect x="20" y="44" width="220" height="296" rx="12" fill="#13306e"/>
  <text x="34" y="70" fill="#fff" font-size="15" font-weight="700">control plane VM</text>
  <text x="34" y="88" fill="#cdd8f5" font-size="12">runs as static pods</text>
  <g font-size="13" font-weight="700">
   <rect x="34" y="100" width="192" height="40" rx="7" fill="#8fb3ff"/><text x="46" y="125" fill="#0b1f4b">kube-apiserver</text>
   <rect x="34" y="148" width="192" height="40" rx="7" fill="#e0115f"/><text x="46" y="173" fill="#fff">etcd</text>
   <rect x="34" y="196" width="92" height="40" rx="7" fill="#fff"/><text x="42" y="221" fill="#0b1f4b" font-size="12">scheduler</text>
   <rect x="134" y="196" width="92" height="40" rx="7" fill="#fff"/><text x="142" y="215" fill="#0b1f4b" font-size="12">controller-</text><text x="142" y="229" fill="#0b1f4b" font-size="12">manager</text>
   <rect x="34" y="250" width="192" height="34" rx="7" fill="none" stroke="#8fb3ff"/><text x="46" y="272" fill="#fff" font-weight="500">kubelet · containerd</text>
   <text x="34" y="320" fill="#cdd8f5" font-weight="500" font-size="12">/etc/kubernetes/pki · certificates</text>
  </g>
  ${arrow('M130 140V146','m3')}
  <g>
   <rect x="276" y="44" width="226" height="138" rx="12" fill="#13306e"/>
   <rect x="276" y="202" width="226" height="138" rx="12" fill="#13306e"/>
  </g>
  <g font-size="12">
   <text x="290" y="68" fill="#fff" font-size="15" font-weight="700">worker 1</text>
   <text x="290" y="88" fill="#cdd8f5">kubelet · containerd · kube-proxy</text>
   <text x="290" y="226" fill="#fff" font-size="15" font-weight="700">worker 2</text>
   <text x="290" y="246" fill="#cdd8f5">kubelet · containerd · kube-proxy</text>
  </g>
  ${pod(290,104,'pod')}${pod(380,104,'pod')}${pod(290,262,'pod')}${pod(380,262,'pod')}
  ${arrow('M272 120C250 120 250 120 230 120','m3')}${arrow('M272 280C250 280 246 140 230 124','m3')}
 </svg>`,
 p5: `<svg viewBox="0 0 520 370" role="img" aria-label="Sidecar mode puts an Envoy beside every pod; ambient mode uses a ztunnel per node and an optional waypoint">${mk('m5')}
  <rect x="190" y="8" width="140" height="40" rx="8" fill="#8fb3ff"/><text x="232" y="33" fill="#0b1f4b" font-size="15" font-weight="700">istiod</text>
  <path d="M220 48 110 66M300 48 420 66" stroke="#8fb3ff" stroke-width="2" stroke-dasharray="5 5" fill="none"/>
  <text x="20" y="80" fill="#fff" font-size="15" font-weight="700">Sidecar mode</text>
  <rect x="10" y="92" width="240" height="268" rx="12" fill="#13306e"/>
  <g font-size="12" font-weight="700">
   <rect x="26" y="110" width="208" height="64" rx="10" fill="#fff"/><rect x="38" y="122" width="90" height="40" rx="6" fill="#8fb3ff"/><text x="56" y="147" fill="#0b1f4b">app</text><rect x="134" y="122" width="88" height="40" rx="6" fill="#e0115f"/><text x="150" y="147" fill="#fff">Envoy</text>
   <rect x="26" y="186" width="208" height="64" rx="10" fill="#fff"/><rect x="38" y="198" width="90" height="40" rx="6" fill="#8fb3ff"/><text x="56" y="223" fill="#0b1f4b">app</text><rect x="134" y="198" width="88" height="40" rx="6" fill="#e0115f"/><text x="150" y="223" fill="#fff">Envoy</text>
   <rect x="26" y="262" width="208" height="64" rx="10" fill="#fff"/><rect x="38" y="274" width="90" height="40" rx="6" fill="#8fb3ff"/><text x="56" y="299" fill="#0b1f4b">app</text><rect x="134" y="274" width="88" height="40" rx="6" fill="#e0115f"/><text x="150" y="299" fill="#fff">Envoy</text>
  </g>
  <text x="26" y="348" fill="#cdd8f5" font-size="12">a proxy per pod · L4 + L7 everywhere</text>
  <text x="280" y="80" fill="#fff" font-size="15" font-weight="700">Ambient mode</text>
  <rect x="270" y="92" width="240" height="268" rx="12" fill="#13306e"/>
  <rect x="286" y="104" width="208" height="46" rx="8" fill="none" stroke="#e0115f" stroke-width="2" stroke-dasharray="6 4"/><text x="298" y="125" fill="#fff" font-size="13" font-weight="700">waypoint (optional)</text><text x="298" y="141" fill="#cdd8f5" font-size="12">L7: routes, retries, L7 auth</text>
  ${pod(286,164,'app')}${pod(374,164,'app')}${pod(286,226,'app')}${pod(374,226,'app')}
  <rect x="286" y="290" width="208" height="40" rx="8" fill="#e0115f"/><text x="298" y="315" fill="#fff" font-size="13" font-weight="700">ztunnel · one per node</text>
  <text x="286" y="348" fill="#cdd8f5" font-size="12">mTLS at L4 · no sidecars, no restarts</text>
 </svg>`,
 p6: `<svg viewBox="0 0 520 360" role="img" aria-label="VirtualMachine creates a VirtualMachineInstance that runs in a virt-launcher pod with QEMU/KVM; a DataVolume imports a disk into a PVC">${mk('m6')}
  ${box(10,14,190,52,'VirtualMachine','desired state, can be stopped')}
  ${arrow('M105 66V96','m6')}
  ${box(10,100,190,52,'VirtualMachineInstance','the running VM')}
  ${arrow('M200 126H238','m6')}
  <rect x="242" y="14" width="268" height="254" rx="12" fill="#13306e" stroke="#8fb3ff"/>
  <text x="256" y="40" fill="#fff" font-size="15" font-weight="700">virt-launcher pod</text>
  <text x="256" y="58" fill="#cdd8f5" font-size="12">scheduled, networked like any pod</text>
  <rect x="256" y="72" width="240" height="140" rx="10" fill="#fff"/>
  <text x="270" y="96" fill="#0b1f4b" font-size="13" font-weight="700">QEMU / KVM</text>
  <rect x="270" y="108" width="212" height="90" rx="8" fill="#e0115f"/>
  <rect x="284" y="122" width="184" height="50" rx="4" fill="#0b1f4b"/>
  <text x="296" y="152" fill="#8fb3ff" font-size="13" font-family="Red Hat Mono, monospace">[rocky@rocky-vm ~]$</text>
  <text x="284" y="190" fill="#fff" font-size="12" font-weight="700">Rocky Linux guest</text>
  <text x="256" y="238" fill="#cdd8f5" font-size="12">/dev/kvm from the node · virt-handler</text>
  ${box(10,196,190,52,'DataVolume','CDI imports a cloud image')}
  ${arrow('M105 248V278','m6')}
  ${box(10,282,190,52,'PVC rocky-root','the VM disk','#e0115f')}
  ${arrow('M200 300C240 300 250 260 300 214','m6')}
  ${box(242,290,268,52,'virtctl','start · console · ssh · migrate')}
 </svg>`,
 p7: `<svg viewBox="0 0 520 360" role="img" aria-label="You push to git, Argo CD pulls the repo and syncs lab-k3s (Flux does the same on lab-kubeadm), and self-heal reverts drift">${mk('m7')}
  ${box(14,24,130,52,'You','commit + PR')}
  ${arrow('M144 50H186','m7')}
  <rect x="190" y="10" width="160" height="82" rx="12" fill="#e0115f"/>
  <text x="206" y="38" fill="#fff" font-size="15" font-weight="700">git: k8s-lab</text>
  <text x="206" y="58" fill="#fff" font-size="12">main = source of truth</text>
  <text x="206" y="76" fill="#fff" font-size="12">encrypted secrets</text>
  ${arrow('M270 92V140','m7')}
  <text x="282" y="122" fill="#cdd8f5" font-size="12">pull + compare</text>
  <rect x="170" y="144" width="200" height="56" rx="10" fill="#8fb3ff"/>
  <text x="186" y="168" fill="#0b1f4b" font-size="15" font-weight="700">Argo CD</text>
  <text x="186" y="186" fill="#0b1f4b" font-size="12">sync · prune · self-heal</text>
  ${arrow('M220 200C180 240 140 250 120 262','m7')}${arrow('M320 200C360 240 390 250 410 262','m7')}
  ${box(20,266,200,62,'lab-k3s','apps · KubeVirt VMs')}
  ${box(300,266,200,62,'lab-kubeadm','apps · Istio config')}
  <path d="M500 270C530 200 440 160 374 172" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="5 5"/>
  <text x="408" y="140" fill="#fff" font-size="12">drift reverted</text>
  <text x="20" y="352" fill="#cdd8f5" font-size="12">bad change? git revert, push, and both clusters follow</text>
 </svg>`,
 p8: `<svg viewBox="0 0 520 360" role="img" aria-label="Terragrunt reads the live repo and applies three units in dependency order: network, then VMs, then add-ons. The units build the lab-iac cluster, Argo CD takes over the apps, and every unit keeps its state and lock on lab-k3s">${mk('m8')}
  ${box(10,12,160,52,'git: iac/live','root.hcl + units')}
  ${arrow('M170 38H200','m8')}
  <rect x="204" y="12" width="306" height="52" rx="10" fill="#8fb3ff"/>
  <text x="218" y="35" fill="#0b1f4b" font-size="15" font-weight="700">terragrunt run --all -- apply</text>
  <text x="218" y="53" fill="#0b1f4b" font-size="12">plans and applies in dependency order</text>
  <path d="M357 64V76M85 76H435" fill="none" stroke="#8fb3ff" stroke-width="2"/>
  ${arrow('M85 76V92','m8')}${arrow('M260 76V92','m8')}${arrow('M435 76V92','m8')}
  ${box(10,96,150,50,'network','libvirt_network · image')}
  ${box(185,96,150,50,'vms','cloud-init · K3s')}
  ${box(360,96,150,50,'addons','helm_release')}
  ${arrow('M160 121H181','m8')}${arrow('M335 121H356','m8')}
  <rect x="10" y="172" width="500" height="116" rx="12" fill="none" stroke="#8fb3ff" stroke-dasharray="6 5"/>
  <text x="24" y="280" fill="#fff" font-size="13" font-weight="700">lab-iac · KVM VMs on the Rocky host</text>
  ${arrow('M85 146V168','m8')}${arrow('M260 146V202','m8')}${arrow('M435 146V202','m8')}
  ${pod(24,206,'server')}${pod(110,206,'agent')}
  <rect x="200" y="206" width="120" height="54" rx="10" fill="#13306e" stroke="#8fb3ff"/>
  <text x="212" y="229" fill="#fff" font-size="13" font-weight="700">K3s cluster</text>
  <text x="212" y="247" fill="#cdd8f5" font-size="12">kubeconfig out</text>
  <rect x="352" y="206" width="144" height="54" rx="10" fill="#e0115f"/>
  <text x="364" y="229" fill="#fff" font-size="13" font-weight="700">Argo CD</text>
  <text x="364" y="247" fill="#fff" font-size="12">then GitOps owns apps</text>
  <rect x="10" y="304" width="500" height="46" rx="10" fill="#13306e" stroke="#e0115f" stroke-width="2"/>
  <text x="24" y="324" fill="#fff" font-size="13" font-weight="700">State on lab-k3s, outside the cluster it builds</text>
  <text x="24" y="341" fill="#cdd8f5" font-size="12">Secret tfstate-default-&lt;unit&gt; · Lease lock-tfstate-… while a run holds it</text>
 </svg>`
};

const WEIGHTS = [['Troubleshooting',30,'Every phase, mainly 3 and 4'],['Cluster architecture, installation and configuration',25,'Phase 3'],['Services and networking',20,'Phase 2, week 5'],['Workloads and scheduling',15,'Phase 2, weeks 3 and 4'],['Storage',10,'Phase 2, week 6']];
ART.p2 = `<div class="bars" aria-label="CKA exam domain weights">${WEIGHTS.map((w,i)=>`<div class="bar${i?'':' top'}"><div class="lb"><span>${w[0]}<br><span class="small">${w[2]}</span></span><b>${w[1]}%</b></div><div class="tr"><i style="width:${w[1]/30*100}%"></i></div></div>`).join('')}<p class="small" style="margin:6px 0 0">CKA domain weights. Bars are scaled to the largest domain.</p></div>`;
ART.p4 = `<div class="timer" id="timer"><div class="small">CKA practice timer · 2 hours</div><div class="clock" id="clock" aria-live="off">2:00:00</div>
 <div class="btns"><button class="btn" id="tStart" type="button">Start</button><button class="btn ghost" id="tTask" type="button">Next task</button><button class="btn ghost" id="tReset" type="button">Reset</button></div>
 <div class="small" id="tInfo">Press Next task as you finish each one. Aim for about 7 minutes a task; slow ones turn pink.</div>
 <ul class="tasks" id="tList"></ul></div>`;
document.querySelectorAll('[data-art]').forEach(el => { el.innerHTML = ART[el.dataset.art] || ''; });

/* ---------- progress store ---------- */
const KEY = 'k8s-course-progress';
let done = {};
try { done = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { done = {}; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(done)); } catch (e) {} };
const items = DATA.items;
const frac = k => items[k] && items[k].length ? items[k].filter(i => done[i]).length / items[k].length : 0;
const allItems = [...new Set(Object.keys(items).filter(k => !/^wk/.test(k)).flatMap(k => items[k]))];

/* ---------- home timeline + roadmap ---------- */
const P = DATA.phases;
const pts = [[70,318],[178,280],[288,300],[372,222],[292,150],[380,104],[470,130],[536,74]];
function drawRoadmap() {
  const path = 'M' + pts.map(p => p.join(' ')).join(' L');
  const st = P.map((p,i) => {
    const [x,y] = pts[i], r = p.cka ? 30 : 22, f = frac('p'+p.n), c = 2*Math.PI*(r+6);
    const lx = i===3 ? x+44 : (i===4 ? x-36 : x - 30), ly = i===3 ? y+6 : y + r + 26;
    const anchor = i===3 ? 'start' : (i===4 ? 'end' : 'start');
    return `<a href="#phase-${p.n}" aria-label="Phase ${p.n}: ${p.name}">
      <ellipse cx="${x}" cy="${y+r+4}" rx="${r}" ry="6" fill="#000" opacity=".25"/>
      <circle cx="${x}" cy="${y}" r="${r+6}" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="5"/>
      <circle cx="${x}" cy="${y}" r="${r+6}" fill="none" stroke="#e0115f" stroke-width="5" stroke-dasharray="${(f*c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${x} ${y})" stroke-linecap="round"/>
      <circle cx="${x}" cy="${y}" r="${r}" fill="${p.cka?'#e0115f':(f===1?'#8fb3ff':'#fff')}"/>
      <text x="${x}" y="${y+7}" text-anchor="middle" font-family="Red Hat Display" font-weight="900" font-size="${p.cka?24:19}" fill="${p.cka?'#fff':'#0b1f4b'}">${p.n}</text>
      <text x="${lx}" y="${ly}" text-anchor="${anchor}" fill="#fff" font-size="14" font-weight="700">${p.name}</text>
      <text x="${lx}" y="${ly+17}" text-anchor="${anchor}" fill="#b7c5ea" font-size="12">${p.weeks.replace('Weeks ','wk ')}</text></a>`;
  }).join('');
  document.getElementById('roadmap').innerHTML = `<svg viewBox="0 0 600 400" role="img" aria-label="Roadmap: eight phases from Foundations to IaC, with the CKA as the first big gate">
    <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#13306e"/><stop offset="1" stop-color="#0b1f4b"/></linearGradient>
    <linearGradient id="h1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c3d82"/><stop offset="1" stop-color="#142e66"/></linearGradient></defs>
    <rect width="600" height="400" rx="16" fill="url(#sky)"/>
    <g fill="#fff" opacity=".55"><circle cx="60" cy="50" r="1.5"/><circle cx="140" cy="90" r="1"/><circle cx="230" cy="40" r="1.6"/><circle cx="470" cy="30" r="1.2"/><circle cx="560" cy="130" r="1.4"/><circle cx="330" cy="70" r="1"/><circle cx="100" cy="160" r="1.2"/></g>
    <circle cx="520" cy="200" r="34" fill="#8fb3ff" opacity=".18"/>
    <path d="M0 250C120 200 200 230 300 190S480 150 600 170V400H0z" fill="#1a3878" opacity=".7"/>
    <path d="M0 320C100 280 220 300 330 270S520 250 600 260V400H0z" fill="url(#h1)"/>
    <path d="M0 370C140 350 260 360 380 340S540 330 600 336V400H0z" fill="#0b1f4b"/>
    <path d="${path}" fill="none" stroke="#0b1f4b" stroke-width="16" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="${path}" fill="none" stroke="#8fb3ff" stroke-width="3" stroke-dasharray="8 8" stroke-linejoin="round"/>
    <g transform="translate(568 20)"><path d="M0 0V44" stroke="#fff" stroke-width="3"/><path d="M0 2h26l-6 8 6 8H0z" fill="#e0115f"/></g>
    ${st}
  </svg>`;
}
function drawTimeline() {
  document.getElementById('timeline').innerHTML = P.map(p => `<a href="#phase-${p.n}" class="${p.cka?'cka':''}" style="flex:${p.span+1} 1 0"><b>${p.n} ${p.name}</b><span>${p.weeks.replace('Weeks ','')}</span><em style="width:${Math.round(frac('p'+p.n)*100)}%"></em></a>`).join('');
}

/* ---------- refresh everything that depends on progress ---------- */
function refresh() {
  document.querySelectorAll('input[data-k]').forEach(i => { i.checked = !!done[i.dataset.k]; });
  Object.keys(items).forEach(k => {
    const n = items[k].filter(i => done[i]).length, t = items[k].length;
    const word = /^wk/.test(k) ? 'sessions' : 'checklist items';
    document.querySelectorAll(`[data-pbar="${k}"]`).forEach(e => e.style.width = (t ? n/t*100 : 0) + '%');
    document.querySelectorAll(`[data-ptxt="${k}"]`).forEach(e => e.textContent = `${n} of ${t} ${word} done`);
    document.querySelectorAll(`[data-pshort="${k}"]`).forEach(e => e.textContent = n === t && t ? 'done' : `${n}/${t}`);
  });
  document.querySelectorAll('[data-row]').forEach(r => r.classList.toggle('done', !!done[r.dataset.row]));
  const d = allItems.filter(i => done[i]).length, pc = Math.round(d/allItems.length*100);
  document.getElementById('pctAll').textContent = pc + '%';
  document.getElementById('barAll').style.width = pc + '%';
  // next up: the first unfinished day, else the first unpassed gate
  const nu = document.getElementById('nextUp'), cb = document.getElementById('contBtn');
  let nextDay = null;
  for (const w of DATA.weeks) { const day = w.days.find(x => !done[x.id]); if (day) { nextDay = [w, day]; break; } }
  const gate = P.find(p => !done['p' + p.n + '-gate']);
  if (nextDay) {
    const [w, day] = nextDay;
    nu.textContent = `Next up: week ${w.n} (${w.short}), ${day.title.replace(/^Day (\d+)/, 'day $1')}.`;
    cb.href = '#week-' + w.n;
    cb.textContent = d ? `Continue week ${w.n}` : 'Start week 1';
  } else if (gate) {
    nu.textContent = `Next up: the phase ${gate.n} gate (${gate.name}).`;
    cb.href = '#phase-' + gate.n + '';
    cb.textContent = `Phase ${gate.n} gate`;
  } else {
    nu.textContent = 'Every phase is complete. Tag phase-08-complete and add the lab-iac rebuild to the README.';
    cb.href = '#phase-8'; cb.textContent = 'Review phase 8';
  }
  drawRoadmap(); drawTimeline();
}

/* ---------- routing ---------- */
const views = [...document.querySelectorAll('[data-view]')].map(v => v.dataset.view);
const pick = document.getElementById('weekPick');
function route() {
  const h = location.hash.slice(1);
  const v = views.includes(h) ? h : 'home';
  document.querySelectorAll('[data-view]').forEach(s => s.classList.toggle('show', s.dataset.view === v));
  const wk = /^week-(\d+)$/.exec(v), w = wk && DATA.weeks.find(x => x.n === +wk[1]);
  const navOn = w ? '#phase-' + w.phase : '#' + v;
  document.querySelectorAll('#nav a').forEach(a => { const on = a.getAttribute('href') === navOn; a.classList.toggle('on', on); if (on) a.scrollIntoView({block:'nearest', inline:'nearest'}); });
  pick.value = w ? v : '';
  window.scrollTo(0, 0);
  const sec = document.querySelector('[data-view].show'), h1 = sec && sec.querySelector('h1');
  if (h1) document.title = h1.textContent.trim().replace(/\s+/g, ' ') + ' | Kubernetes course';
  const jump = pendingJump; pendingJump = null;
  if (jump && sec && sec.contains(jump)) landOn(jump);
  else if (h1 && routed) { h1.tabIndex = -1; h1.focus({preventScroll: true}); }
  routed = true;
}
let pendingJump = null, routed = false;
function landOn(el) {
  el.scrollIntoView({block: 'start'});
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus({preventScroll: true});
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1800);
}
window.addEventListener('hashchange', route);

/* ---------- events ---------- */
document.addEventListener('change', e => {
  if (e.target === pick) { if (pick.value) location.hash = pick.value; return; }
  const k = e.target.dataset && e.target.dataset.k;
  if (!k) return;
  if (e.target.checked) done[k] = Date.now(); else delete done[k];
  save(); refresh();
});
document.addEventListener('click', e => {
  const go = e.target.closest('[data-go]');
  if (go) { const t = document.getElementById(go.dataset.go); if (t) t.scrollIntoView({block:'start'}); return; }
  const cp = e.target.closest('.copy');
  if (cp) {
    const txt = cp.closest('.code').querySelector('code').textContent;
    const ok = () => { cp.textContent = 'Copied'; setTimeout(() => cp.textContent = 'Copy', 1500); };
    try { navigator.clipboard.writeText(txt).then(ok, () => { selectCode(cp); }); } catch (err) { selectCode(cp); }
    return;
  }
  const ob = e.target.closest('.opts button');
  if (ob) {
    const q = ob.closest('.q'), c = +q.dataset.c, i = +ob.dataset.i;
    q.querySelectorAll('button').forEach(b => { b.classList.remove('right','wrong'); if (+b.dataset.i === c && i === c) b.classList.add('right'); });
    ob.classList.add(i === c ? 'right' : 'wrong');
    const w = q.querySelector('.why'); w.hidden = false;
    w.textContent = (i === c ? 'Right. ' : 'Not quite. ') + w.textContent.replace(/^(Right\. |Not quite\. )/, '');
  }
});
function selectCode(btn) {
  const el = btn.closest('.code').querySelector('code'), r = document.createRange();
  r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  btn.textContent = 'Selected';
  setTimeout(() => btn.textContent = 'Copy', 1500);
}

/* ---------- exam timer ---------- */
const T = {left: 7200, run: false, id: 0, last: 7200, tasks: []};
const clock = document.getElementById('clock'), tStart = document.getElementById('tStart'), tList = document.getElementById('tList'), tInfo = document.getElementById('tInfo');
const fmt = s => { const h = Math.floor(s/3600), m = Math.floor(s%3600/60), x = s%60; return h + ':' + String(m).padStart(2,'0') + ':' + String(x).padStart(2,'0'); };
const mmss = s => Math.floor(s/60) + 'm ' + String(s%60).padStart(2,'0') + 's';
function tick() {
  if (T.left > 0) T.left--;
  clock.textContent = fmt(T.left);
  clock.classList.toggle('low', T.left <= 900);
  if (T.left === 0) { stop(); tInfo.textContent = 'Time. Review every task you missed or ran slowly, and write the lessons into notes/.'; }
}
function stop() { clearInterval(T.id); T.run = false; tStart.textContent = 'Start'; }
tStart.addEventListener('click', () => {
  if (T.run) { stop(); tStart.textContent = 'Resume'; return; }
  if (T.left === 0) return;
  T.run = true; tStart.textContent = 'Pause'; T.id = setInterval(tick, 1000);
});
document.getElementById('tTask').addEventListener('click', () => {
  if (!T.run) return;
  const took = T.last - T.left; T.last = T.left; T.tasks.push(took);
  tList.innerHTML = T.tasks.map((t,i) => `<li class="${t>420?'slow':''}">Task ${i+1}: ${mmss(t)}</li>`).join('');
  const avg = Math.round(T.tasks.reduce((a,b)=>a+b,0)/T.tasks.length);
  tInfo.textContent = `${T.tasks.length} done · average ${mmss(avg)} · ${Math.floor(T.left/60)} minutes left`;
});
document.getElementById('tReset').addEventListener('click', () => {
  stop(); T.left = 7200; T.last = 7200; T.tasks = []; clock.textContent = fmt(7200); clock.classList.remove('low'); tList.innerHTML = '';
  tInfo.textContent = 'Press Next task as you finish each one. Aim for about 7 minutes a task; slow ones turn pink.';
});

const hdr = document.querySelector('header.top');
/* ---------- study controls: modals, search, progress backup, badges, solutions ---------- */
const el = (tag, attrs, ...kids) => {
  const n = document.createElement(tag);
  for (const k in (attrs || {})) { if (k === 'class') n.className = attrs[k]; else if (k === 'text') n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]); }
  kids.flat().forEach(c => n.append(c));
  return n;
};
let modal = null, lastFocus = null;
function openModal(ovl, focusEl) {
  if (modal) closeModal(true);
  lastFocus = document.activeElement;
  ovl.hidden = false; modal = ovl;
  document.documentElement.classList.add('lock');
  (focusEl || ovl.querySelector('.dlg')).focus();
}
function closeModal(keepFocus) {
  if (!modal) return;
  modal.hidden = true; modal = null;
  document.documentElement.classList.remove('lock');
  if (!keepFocus && lastFocus && document.contains(lastFocus) && lastFocus.focus) lastFocus.focus({preventScroll: true});
}
function makeModal(id, title, body) {
  const h = el('h2', {id: id + 'T', text: title});
  const x = el('button', {class: 'btn ghost sm dx', type: 'button', 'aria-label': 'Close'}, 'Close');
  const dlg = el('div', {class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id + 'T', tabindex: '-1'}, el('div', {class: 'dh2'}, h, x), body);
  const ovl = el('div', {class: 'ovl', id, hidden: ''}, dlg);
  ovl.addEventListener('mousedown', e => { if (e.target === ovl) closeModal(); });
  x.addEventListener('click', () => closeModal());
  document.body.append(ovl);
  return ovl;
}
document.addEventListener('keydown', e => {
  if (modal && e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
  if (modal && e.key === 'Tab') {
    const f = [...modal.querySelectorAll('button,input,textarea,select,a[href],[tabindex="0"]')].filter(n => !n.disabled && n.offsetParent !== null);
    if (!f.length) return;
    const a = document.activeElement, first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (a === first || a === modal.querySelector('.dlg'))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    else if (!modal.contains(a)) { e.preventDefault(); first.focus(); }
    return;
  }
  const t = e.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  const k = e.key.toLowerCase();
  if ((k === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey) || (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey)) {
    if (typing) return;
    e.preventDefault();
    if (modal === srch.ovl) closeModal(); else srch.open();
  }
});

/* search */
const srch = (() => {
  let index = null, results = [], active = -1, tokens = [];
  const input = el('input', {id: 'srchIn', type: 'text', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'srchList', 'aria-autocomplete': 'list', 'aria-label': 'Search phases, weeks, days, concepts and commands', placeholder: 'Search phases, weeks, days, commands…', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off'});
  const list = el('ul', {id: 'srchList', role: 'listbox', 'aria-label': 'Search results', class: 'sres'});
  const stat = el('p', {class: 'small', role: 'status', 'aria-live': 'polite'});
  const body = el('div', {}, input, stat, list, el('p', {class: 'small hint'}, 'Up and down to choose, Enter to jump, Esc to close. Press / or Ctrl+K any time.'));
  const ovl = makeModal('srchOvl', 'Search the course', body);
  ovl.classList.add('top');
  ovl.querySelector('.dh2 h2').classList.add('vh');

  const clip = (s, n) => s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
  const norm = s => s.replace(/\s+/g, ' ').trim();
  function build() {
    const out = [];
    const add = (kind, title, ctx, hay, view, node, extra) => out.push(Object.assign({kind, title, ctx, hay: (title + ' ' + hay).toLowerCase(), tl: title.toLowerCase(), view, node}, extra || {}));
    document.querySelectorAll('[data-view]').forEach(sec => {
      const view = sec.dataset.view, h1 = sec.querySelector('h1'), wl = sec.querySelector('.wl');
      const wk = /^week-(\d+)$/.exec(view), ph = /^phase-(\d+)$/.exec(view);
      let title = h1 ? norm(h1.textContent) : view, kind = 'Page';
      if (wk) { kind = 'Week'; title = 'Week ' + wk[1] + ': ' + title; }
      else if (ph) { kind = 'Phase'; title = 'Phase ' + ph[1] + ': ' + title; }
      const lede = sec.querySelector('.lede');
      add(kind, title, wl ? norm(wl.textContent) : '', lede ? norm(lede.textContent) : '', view, null);
      const where = n => { const d = n.closest('.day'), h = (d || n.closest('.band')) && (d || n.closest('.band')).querySelector('h2'); return h ? norm(h.textContent) : title; };
      sec.querySelectorAll('.day').forEach(d => {
        const h2 = d.querySelector('h2'), goal = d.querySelector('.goal');
        add('Day', norm(h2 ? h2.textContent : d.id), (wk ? 'Week ' + wk[1] : title), goal ? norm(goal.textContent.replace(/^Goal:\s*/, '')) : '', view, d);
        d.querySelectorAll('h3').forEach(h3 => {
          if (!/^Learn/.test(h3.textContent)) return;
          const ul = h3.nextElementSibling;
          if (ul) ul.querySelectorAll(':scope > li').forEach(li => { const t = norm(li.textContent); add('Learn', clip(t, 110), norm(h2.textContent), t, view, li); });
        });
        d.querySelectorAll('ol.do > li').forEach(li => {
          const p = li.querySelector(':scope > p') || li, t = norm(p.textContent); if (t) add('Step', clip(t, 110), norm(h2.textContent), '', view, li);
        });
      });
      sec.querySelectorAll('.card').forEach(c => {
        const h3 = c.querySelector('h3'); if (h3) add('Concept', norm(h3.textContent), where(c), norm(c.textContent), view, c);
      });
      sec.querySelectorAll('.code').forEach(c => {
        const code = c.querySelector('code'); if (!code) return;
        const txt = code.textContent, lines = txt.split('\n').map(l => l.trim()).filter(Boolean);
        const first = lines.find(l => !/^#/.test(l)) || lines[0] || '';
        add('Command', clip(first, 110), where(c), txt, view, c, {lines});
      });
    });
    return out;
  }
  const KIND_W = {Phase: 0, Week: 0, Page: 1, Day: 2, Concept: 4, Learn: 5, Step: 6, Command: 6};
  function score(e, toks, q) {
    let s = KIND_W[e.kind] || 0;
    if (e.tl === q) s -= 60; else if (e.tl.startsWith(q)) s -= 40;
    for (const t of toks) {
      const i = e.hay.indexOf(t); if (i < 0) return null;
      const ti = e.tl.indexOf(t);
      s += ti >= 0 ? ti / 20 - 6 : 14 + Math.min(i, 400) / 40;
      if (i === 0 || /[\s\-\/:._]/.test(e.hay[i - 1])) s -= 3;
    }
    return s;
  }
  function fuzzy(e, q) {
    let j = 0; const t = e.tl;
    for (let i = 0; i < t.length && j < q.length; i++) if (t[i] === q[j]) j++;
    return j === q.length ? 100 + t.length / 10 : null;
  }
  function hl(text) {
    const f = document.createDocumentFragment(); if (!tokens.length) { f.append(text); return f; }
    const re = new RegExp('(' + tokens.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig');
    text.split(re).forEach((p, i) => f.append(i % 2 ? el('mark', {text: p}) : p));
    return f;
  }
  function run() {
    const q = input.value.trim().toLowerCase();
    tokens = q.split(/\s+/).filter(Boolean); results = []; active = -1;
    if (!q) { render(); return; }
    if (!index) index = build();
    let r = [];
    index.forEach(e => { const s = score(e, tokens, q); if (s !== null) r.push([s, e]); });
    if (!r.length && q.length > 1) index.forEach(e => { const s = fuzzy(e, q.replace(/\s+/g, '')); if (s !== null) r.push([s, e]); });
    r.sort((a, b) => a[0] - b[0]);
    results = r.slice(0, 40).map(x => x[1]);
    render();
  }
  function render() {
    list.textContent = '';
    input.setAttribute('aria-expanded', results.length ? 'true' : 'false');
    input.removeAttribute('aria-activedescendant');
    if (!input.value.trim()) stat.textContent = 'Type to search.';
    else stat.textContent = results.length ? results.length + (results.length === 40 ? '+' : '') + ' results' : 'No matches.';
    results.forEach((e, i) => {
      let line = e.title;
      if (e.kind === 'Command' && e.lines) line = e.lines.find(l => tokens.every(t => l.toLowerCase().includes(t))) || e.lines.find(l => tokens.some(t => l.toLowerCase().includes(t))) || e.title;
      const li = el('li', {id: 'sr' + i, role: 'option', 'aria-selected': 'false', class: 'sr'},
        el('span', {class: 'sk k-' + e.kind.toLowerCase()}, e.kind),
        el('span', {class: 'st' + (e.kind === 'Command' ? ' mono' : '')}, hl(clip(line, 140))),
        e.ctx ? el('span', {class: 'sc small'}, e.ctx) : '');
      li.addEventListener('mousemove', () => { if (active !== i) setActive(i, true); });
      li.addEventListener('click', () => go(i));
      list.append(li);
    });
  }
  function setActive(i, noScroll) {
    const old = list.children[active]; if (old) old.setAttribute('aria-selected', 'false');
    active = i;
    const n = list.children[i];
    if (!n) { input.removeAttribute('aria-activedescendant'); return; }
    n.setAttribute('aria-selected', 'true'); input.setAttribute('aria-activedescendant', n.id);
    if (!noScroll) n.scrollIntoView({block: 'nearest'});
  }
  function go(i) {
    const e = results[i]; if (!e) return;
    closeModal(true);
    const cur = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
    pendingJump = e.node;
    if (cur === e.view) route(); else location.hash = '#' + e.view;
  }
  input.addEventListener('input', run);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (results.length) setActive((active + 1) % results.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (results.length) setActive((active - 1 + results.length) % results.length); }
    else if (e.key === 'Enter') { e.preventDefault(); go(active >= 0 ? active : 0); }
  });
  function open() { openModal(ovl, input); input.select(); if (!input.value) render(); }
  return {open, ovl};
})();

/* progress backup: export, import, reset */
const prog = (() => {
  const valid = new Set(Object.values(items).flat());
  const FORMAT = 'k8s-course-progress';
  const msg = el('p', {class: 'pmsg', role: 'status', 'aria-live': 'polite'});
  const say = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); };
  const count = () => Object.keys(done).filter(k => valid.has(k)).length;
  const payload = () => JSON.stringify({format: FORMAT, version: 1, exported: new Date().toISOString(), done}, null, 2);

  const dl = el('button', {class: 'btn sm', type: 'button'}, 'Download JSON');
  const cp = el('button', {class: 'btn ghost sm', type: 'button'}, 'Copy JSON');
  dl.addEventListener('click', () => {
    try {
      const url = URL.createObjectURL(new Blob([payload()], {type: 'application/json'}));
      const a = el('a', {href: url, download: 'k8s-course-progress-' + new Date().toISOString().slice(0, 10) + '.json'});
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
      say('Exported ' + count() + ' items. If nothing downloaded, use Copy JSON instead.');
    } catch (err) { say('The download was blocked here. Use Copy JSON instead.', true); }
  });
  cp.addEventListener('click', () => {
    const fail = () => { paste.value = payload(); paste.select(); say('Copy was blocked: the JSON is in the box below, select and copy it by hand.', true); };
    try { navigator.clipboard.writeText(payload()).then(() => say('Copied ' + count() + ' items to the clipboard.'), fail); } catch (err) { fail(); }
  });

  const file = el('input', {type: 'file', accept: 'application/json,.json', id: 'impFile'});
  const paste = el('textarea', {id: 'impText', rows: '3', 'aria-label': 'Or paste progress JSON here', placeholder: 'Or paste progress JSON here', spellcheck: 'false'});
  const load = el('button', {class: 'btn ghost sm', type: 'button'}, 'Check pasted JSON');
  const mode = el('fieldset', {class: 'mode', hidden: ''}, el('legend', {text: 'How should it be applied?'}),
    el('label', {}, el('input', {type: 'radio', name: 'impMode', value: 'merge', checked: ''}), ' Merge: keep what you have and add the imported ticks'),
    el('label', {}, el('input', {type: 'radio', name: 'impMode', value: 'replace'}), ' Replace: discard current progress and use the imported file'));
  const sum = el('p', {class: 'small', hidden: ''});
  const apply = el('button', {class: 'btn sm', type: 'button', hidden: ''}, 'Apply import');
  let pending = null, armed = 0;
  const disarm = () => { clearTimeout(armed); apply.textContent = 'Apply import'; apply.classList.remove('arm'); };
  mode.addEventListener('change', disarm);

  function parse(text) {
    let o; try { o = JSON.parse(text); } catch (e) { return {err: 'That is not valid JSON.'}; }
    if (o && typeof o === 'object' && !Array.isArray(o) && o.done && typeof o.done === 'object' && !Array.isArray(o.done)) {
      if (o.format && o.format !== FORMAT) return {err: 'This file is not a course progress export.'};
      o = o.done;
    }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {err: 'Expected an object of finished item ids.'};
    const ok = {}; let skipped = 0, bad = 0;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (!(v === true || (typeof v === 'number' && isFinite(v) && v > 0))) { bad++; continue; }
      if (!valid.has(k)) { skipped++; continue; }
      ok[k] = v === true ? Date.now() : v;
    }
    if (!Object.keys(ok).length) return {err: 'No known progress ids found in that file' + (skipped + bad ? ' (' + (skipped + bad) + ' entries ignored).' : '.')};
    return {ok, skipped, bad};
  }
  function stage(text) {
    disarm(); const r = parse(text);
    if (r.err) { pending = null; mode.hidden = sum.hidden = apply.hidden = true; say(r.err, true); return; }
    pending = r.ok;
    const n = Object.keys(r.ok).length, fresh = Object.keys(r.ok).filter(k => !done[k]).length;
    sum.textContent = n + ' finished items found, ' + fresh + ' not ticked yet here. You have ' + count() + ' now.' + (r.skipped + r.bad ? ' ' + (r.skipped + r.bad) + ' unrecognised entries will be ignored.' : '');
    mode.hidden = sum.hidden = apply.hidden = false; say('');
  }
  file.addEventListener('change', () => {
    const f = file.files[0]; if (!f) return;
    if (f.size > 1e6) { say('That file is too large to be a progress export.', true); return; }
    const r = new FileReader();
    r.onload = () => stage(String(r.result)); r.onerror = () => say('Could not read that file.', true);
    r.readAsText(f);
  });
  load.addEventListener('click', () => { if (paste.value.trim()) stage(paste.value); else say('Paste some JSON first.', true); });
  apply.addEventListener('click', () => {
    if (!pending) return;
    const replace = mode.querySelector('input:checked').value === 'replace';
    if (!armed) {
      apply.textContent = replace ? 'Click again to replace everything' : 'Click again to merge';
      apply.classList.add('arm'); armed = setTimeout(() => { armed = 0; disarm(); }, 6000); return;
    }
    clearTimeout(armed); armed = 0;
    done = replace ? Object.assign({}, pending) : Object.assign({}, done, Object.fromEntries(Object.entries(pending).filter(([k]) => !done[k])));
    save(); refresh();
    say((replace ? 'Replaced: ' : 'Merged: ') + count() + ' items are now ticked.');
    pending = null; mode.hidden = sum.hidden = apply.hidden = true; disarm(); file.value = ''; paste.value = '';
  });

  const word = el('input', {type: 'text', id: 'rstWord', 'aria-label': 'Type RESET to confirm', placeholder: 'RESET', autocomplete: 'off', spellcheck: 'false', class: 'rst'});
  const rst = el('button', {class: 'btn sm danger', type: 'button', disabled: ''}, 'Reset all progress');
  word.addEventListener('input', () => { rst.disabled = word.value.trim() !== 'RESET'; });
  rst.addEventListener('click', () => {
    if (word.value.trim() !== 'RESET') return;
    done = {}; save(); refresh(); word.value = ''; rst.disabled = true;
    say('Progress cleared. Import your backup if that was a mistake.');
  });

  const body = el('div', {class: 'pbody'},
    el('p', {class: 'small'}, 'Progress lives in this browser only. Export a copy now and then, or to move it to another machine.'),
    el('section', {}, el('h3', {text: 'Export'}), el('div', {class: 'btns'}, dl, cp)),
    el('section', {}, el('h3', {text: 'Import'}), el('label', {class: 'small', for: 'impFile'}, 'Choose a progress JSON file'), file, paste, load, mode, sum, apply),
    el('section', {}, el('h3', {text: 'Reset'}), el('p', {class: 'small'}, 'This clears every tick on this device. Export first. Type RESET to unlock the button.'), el('div', {class: 'btns'}, word, rst)),
    msg);
  const ovl = makeModal('progOvl', 'Progress backup', body);
  return {open: () => { say(''); openModal(ovl, ovl.querySelector('.dlg')); }};
})();

/* header buttons, home link and skip link */
(() => {
  const ico = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 20 20'); s.setAttribute('width', '18'); s.setAttribute('height', '18'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };
  const sb = el('button', {class: 'hbtn', type: 'button', 'aria-label': 'Search the course', 'aria-keyshortcuts': '/ Control+K Meta+K'}, ico('<circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M13 13l5 5" stroke="currentColor" stroke-width="2"/>'), el('span', {class: 'hl', text: 'Search'}), el('kbd', {text: '/'}));
  const pb = el('button', {class: 'hbtn', type: 'button', 'aria-label': 'Progress backup: export, import or reset', 'aria-haspopup': 'dialog'}, ico('<path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M3 15h14" fill="none" stroke="currentColor" stroke-width="2"/>'), el('span', {class: 'hl', text: 'Backup'}));
  sb.addEventListener('click', () => srch.open()); pb.addEventListener('click', () => prog.open());
  /* theme: system (follow the OS) -> light -> dark. The choice is saved in localStorage and
     applied before first paint by the small script in <head>, so there is no flash. */
  const TKEY = 'k8s-course-theme', root = document.documentElement, order = ['system', 'light', 'dark'];
  const ticons = {
    system: '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 3a7 7 0 0 1 0 14z" fill="currentColor"/>',
    light: '<circle cx="10" cy="10" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 1.5v2.5M10 16v2.5M1.5 10H4M16 10h2.5M4 4l1.8 1.8M14.2 14.2 16 16M4 16l1.8-1.8M14.2 5.8 16 4" stroke="currentColor" stroke-width="2"/>',
    dark: '<path d="M16.5 12.5A7 7 0 0 1 7.5 3.5a7 7 0 1 0 9 9z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'};
  const tname = {system: 'System', light: 'Light', dark: 'Dark'};
  const tb = el('button', {class: 'hbtn', type: 'button'});
  const showTheme = t => {
    const next = order[(order.indexOf(t) + 1) % order.length];
    tb.replaceChildren(ico(ticons[t]), el('span', {class: 'hl', text: tname[t]}));
    tb.setAttribute('aria-label', `Colour theme: ${tname[t].toLowerCase()}. Switch to ${tname[next].toLowerCase()}`);
    tb.title = `Theme: ${tname[t]} (click for ${tname[next]})`;
  };
  const setTheme = (t, keep) => {
    if (t === 'system') delete root.dataset.theme; else root.dataset.theme = t;
    if (keep) { try { if (t === 'system') localStorage.removeItem(TKEY); else localStorage.setItem(TKEY, t); } catch (e) {} }
    showTheme(t);
  };
  tb.addEventListener('click', () => setTheme(order[(order.indexOf(root.dataset.theme || 'system') + 1) % order.length], true));
  window.addEventListener('storage', e => { if (e.key === TKEY) setTheme(e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'system'); });
  showTheme(root.dataset.theme || 'system');
  hdr.querySelector('.wrap').insertBefore(el('div', {class: 'hbtns'}, sb, pb, tb), pick);
  const btns = document.querySelector('[data-view="home"] .hero .btns');
  if (btns) { const b = el('button', {class: 'btn ghost', type: 'button'}, 'Back up progress'); b.addEventListener('click', () => prog.open()); btns.append(b); }
  const main = document.querySelector('main'), skip = el('a', {class: 'skip', href: '#home'}, 'Skip to content');
  main.tabIndex = -1;
  skip.addEventListener('click', e => { e.preventDefault(); const h = document.querySelector('[data-view].show h1'); (h || main).tabIndex = -1; (h || main).focus(); });
  document.body.prepend(skip);
})();

/* cluster badges: colour plus a shape and the words, never colour alone */
document.querySelectorAll('.tag').forEach(t => {
  const m = /^Cluster:\s*(.*)$/.exec(t.textContent.trim()); if (!m) return;
  const names = [...new Set((m[1].match(/lab-(k3s|kubeadm|iac)/g) || []).map(x => x.slice(4)))];
  if (/\bboth\b/i.test(m[1]) && !names.length) names.push('k3s', 'kubeadm');
  if (!names.length) return;
  t.classList.add('cl', 'cl-' + (names.length > 1 ? 'multi' : names[0]));
  t.style.setProperty('--c1', `var(--cl-${names[0]})`); t.style.setProperty('--c2', `var(--cl-${names[1] || names[0]})`);
  t.dataset.cluster = names.join('+');
  t.title = 'Target cluster: ' + m[1];
});

/* expand / collapse all reference solutions */
(() => {
  const groups = [];
  document.querySelectorAll('[data-view]').forEach(sec => {
    const ds = [...sec.querySelectorAll('details')]; if (!ds.length) return;
    const b = el('button', {class: 'solbtn', type: 'button'});
    const sync = () => { const open = ds.filter(d => d.open).length; b.textContent = open === ds.length ? 'Collapse all solutions' : 'Expand all solutions'; b.setAttribute('aria-label', b.textContent + ' (' + ds.length + ' on this page)'); };
    b.addEventListener('click', () => { const to = !ds.every(d => d.open); ds.forEach(d => { d.open = to; }); sync(); });
    const bar = sec.querySelector('.sub .wrap');
    if (bar) bar.append(b); else { const f = sec.querySelector('.day'); if (f) f.parentNode.insertBefore(el('div', {class: 'solbar'}, b), f); else return; }
    groups.push(sync); sync();
  });
  document.addEventListener('toggle', e => { if (e.target.tagName === 'DETAILS') groups.forEach(f => f()); }, true);
})();

/* quiz answers announce themselves */
document.querySelectorAll('.q .why').forEach(w => w.setAttribute('role', 'status'));

const setH = () => document.documentElement.style.setProperty('--hh', hdr.offsetHeight + 'px');
const hro = new ResizeObserver(setH); hro.observe(hdr);
refresh();
route();
// fade whichever end of the header nav has more links past it
(() => {
  const nav = document.getElementById('nav');
  const fade = () => {
    nav.classList.toggle('fl', nav.scrollLeft > 2);
    nav.classList.toggle('fr', nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2);
  };
  nav.addEventListener('scroll', fade, {passive: true});
  new ResizeObserver(fade).observe(nav);
  window.addEventListener('hashchange', () => requestAnimationFrame(fade));
  fade();
})();
}
