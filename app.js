import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {
  getFirestore, collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, runTransaction
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBHXm8-ZRTtYyWBhl3l_AOjNx0ZTObGKDA",
  authDomain: "happy-hospital-abc8e.firebaseapp.com",
  projectId: "happy-hospital-abc8e",
  storageBucket: "happy-hospital-abc8e.firebasestorage.app",
  messagingSenderId: "890342532980",
  appId: "1:890342532980:web:dd4007b602fea873ac6e21",
  measurementId: "G-TPG7BQMP75"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// CREDENTIALS (Edit here to force re-login on password change)
const USERS = {
  admin: { username: "admin", password: "1345", role: "Admin", label: "Super Admin" },
  staff: { username: "reception", password: "1122", role: "SubAdmin", label: "Front Desk" }
};
const PASS_SIG = btoa(JSON.stringify(Object.values(USERS).map(u => `${u.username}:${u.password}`)));

const MAX_FAILED_ATTEMPTS = 3;
const F2 = ["Cabin 201", "Cabin 202", "Cabin 203"];
const F3 = ["Cabin 301", "Cabin 302", "Cabin 303", "Cabin 304", "Cabin 305", "Cabin 306", "Cabin 307", "Cabin 308", "Cabin 309"];
const ALL_CAB = [...F2, ...F3];

let activeUser = null;
let admissions = [];
let bills = [];
let failedAttempts = 0;

document.addEventListener("DOMContentLoaded", () => {
  startClock();
  initDates();
  enforceNumeric11Inputs();
  checkSession();
  bindUI();
  syncDB();
});

function startClock() {
  setInterval(() => {
    const el = document.getElementById("clock-box");
    if (el) el.textContent = new Date().toLocaleTimeString("en-US");
  }, 1000);
}

function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split("T")[0];
}

function nowTimeStr() {
  return new Date().toLocaleString("en-US", {
    year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit"
  });
}

function monthRange(ym) {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  const mm = String(m).padStart(2, "0");
  return { first: `${y}-${mm}-01`, last: `${y}-${mm}-${String(last).padStart(2, "0")}` };
}

function initDates() {
  const t = todayISO();
  const r = monthRange(t.slice(0, 7));

  // Lock Admission Date and Billing Date to Current Date only (past & future disabled)
  ["a-date", "b-date"].forEach(id => {
    const el = document.getElementById(id);
    el.value = t;
    el.min = t;
    el.max = t;
  });

  document.getElementById("adm-due-date").value = t;
  document.getElementById("f-month").value = t.slice(0, 7);
  ["f-from", "ot-from", "cm-from", "ad-from"].forEach(id => (document.getElementById(id).value = r.first));
  ["f-to", "ot-to", "cm-to", "ad-to"].forEach(id => (document.getElementById(id).value = r.last));
}

function enforceNumeric11Inputs() {
  document.querySelectorAll(".phone-11").forEach(inp => {
    inp.addEventListener("input", () => {
      inp.value = inp.value.replace(/\D/g, "").slice(0, 11);
    });
  });
}

function isValid11DigitPhone(val) {
  return /^\d{11}$/.test(String(val || "").trim());
}

function checkSession() {
  const raw = sessionStorage.getItem("hh_sess");
  if (!raw) return lockUI();
  try {
    const s = JSON.parse(raw);
    if (s.sig !== PASS_SIG) {
      sessionStorage.removeItem("hh_sess");
      return lockUI("Password has been changed. Please login again with the new password.");
    }
    unlockUI(s.user);
  } catch {
    sessionStorage.removeItem("hh_sess");
    lockUI();
  }
}

function lockUI(msg = "") {
  document.getElementById("main-portal").classList.add("hidden");
  document.getElementById("lock-screen").classList.remove("hidden");
  document.getElementById("u-input").value = "";
  document.getElementById("p-input").value = "";
  const err = document.getElementById("login-error");
  if (msg) {
    err.textContent = msg;
    err.classList.remove("hidden");
  } else {
    err.classList.add("hidden");
  }
}

function unlockUI(u) {
  failedAttempts = 0;
  activeUser = u;
  sessionStorage.setItem("hh_sess", JSON.stringify({ user: u, sig: PASS_SIG }));
  document.getElementById("lock-screen").classList.add("hidden");
  document.getElementById("main-portal").classList.remove("hidden");
  document.getElementById("role-tag").textContent = `${u.label} (${u.role})`;
  document.querySelectorAll(".admin-tab").forEach(el => el.classList.toggle("hidden", u.role !== "Admin"));
  window.openTab("v-hub");
}

function syncDB() {
  onSnapshot(collection(db, "admissions"), snap => {
    document.getElementById("conn-status").textContent = "Cloud Online • Live Sync";
    admissions = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    renderAll();
  }, () => {
    document.getElementById("conn-status").textContent = "Check Firestore Rules";
  });

  onSnapshot(collection(db, "bills"), snap => {
    bills = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    renderAll();
  });
}

function renderAll() {
  renderKPIs();
  renderNextID();
  renderCabins();
  renderAdmSelect();
  renderAdmissionDueTable();
  renderDueTable();
  renderHistory();
  renderOT();
  renderComm();
  renderAdmin();
}

// Admission Advance, Admission Due, and Billing totals are kept separate
function renderKPIs() {
  let admAdvanceTotal = 0;
  let admDueTotal = 0;
  let billed = 0, paid = 0, due = 0, dueRec = 0, disc = 0;

  admissions.forEach(a => {
    if (a.status !== "Cancelled") {
      admAdvanceTotal += Number(a.advance || 0);
      admDueTotal += Number(a.admissionDue || 0);
    }
  });

  bills.forEach(b => {
    billed += Number(b.netBill || 0);
    paid += Number(b.totalPaid || 0);
    due += Number(b.dueAmount || 0);
    dueRec += Number(b.dueRecovered || 0);
    disc += Number(b.discount || 0);
  });

  document.getElementById("k-adm-adv").textContent = `${admAdvanceTotal.toLocaleString()} BDT`;
  document.getElementById("k-adm-due").textContent = `${admDueTotal.toLocaleString()} BDT`;
  document.getElementById("k-billed").textContent = `${billed.toLocaleString()} BDT`;
  document.getElementById("k-paid").textContent = `${paid.toLocaleString()} BDT`;
  document.getElementById("k-due").textContent = `${due.toLocaleString()} BDT`;
  document.getElementById("k-due-rec").textContent = `${dueRec.toLocaleString()} BDT`;
  document.getElementById("k-disc").textContent = `${disc.toLocaleString()} BDT`;
}

function renderNextID() {
  let max = 1000;
  [...admissions, ...bills].forEach(x => {
    const n = parseInt(String(x.patientId || "").replace(/\D/g, ""), 10);
    if (!isNaN(n) && n > max) max = n;
  });
  document.getElementById("next-id-lbl").textContent = `HH-${max + 1}`;
}

function occMap() {
  const m = {};
  admissions.forEach(a => { if (a.status === "Admitted" && a.cabin) m[a.cabin] = a; });
  return m;
}

function renderCabins() {
  const m = occMap();
  const sel = document.getElementById("a-cabin");
  const cur = sel.value;
  sel.innerHTML = `<option value="">-- Select Cabin --</option>`;
  ALL_CAB.forEach(c => {
    if (!m[c]) sel.innerHTML += `<option value="${c}">${c} (Free)</option>`;
  });
  sel.innerHTML += `<option value="General Ward">General Ward</option>`;
  if (cur) sel.value = cur;

  document.getElementById("h-free-cnt").textContent = ALL_CAB.filter(c => !m[c]).length;
  document.getElementById("h-adm-cnt").textContent = admissions.filter(a => a.status === "Admitted").length;

  const paint = (id, list) => {
    document.getElementById(id).innerHTML = list.map(c => {
      const o = m[c];
      return o
        ? `<div class="c-tile busy"><strong>${c}</strong> <span class="badge b-amber">BUSY</span><p style="font-size:12.5px;margin-top:6px;font-weight:700;">${o.patientName}</p><small>${o.patientId} • ${o.doctor}</small></div>`
        : `<div class="c-tile free"><strong>${c}</strong> <span class="badge b-green">FREE</span><p style="font-size:12px;margin-top:6px;color:#15803d;">Available</p></div>`;
    }).join("");
  };
  paint("cab-f2", F2);
  paint("cab-f3", F3);
}

function renderAdmSelect() {
  const sel = document.getElementById("b-sel-adm");
  const cur = sel.value;
  sel.innerHTML = `<option value="">-- Select Admitted Patient --</option>`;
  admissions.filter(a => a.status === "Admitted").forEach(a => {
    sel.innerHTML += `<option value="${a.patientId}">${a.patientId} — ${a.patientName} (${a.cabin})</option>`;
  });
  if (cur) sel.value = cur;
}

function bindUI() {
  document.getElementById("login-form").addEventListener("submit", e => {
    e.preventDefault();
    const u = document.getElementById("u-input").value.trim();
    const p = document.getElementById("p-input").value;
    const hit = Object.values(USERS).find(x => x.username === u && x.password === p);

    if (!hit) {
      failedAttempts += 1;
      if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
        failedAttempts = 0;
        sessionStorage.removeItem("hh_sess");
        document.getElementById("main-portal").classList.add("hidden");
        document.getElementById("lock-screen").classList.remove("hidden");
        lockUI("Access Denied — Too many failed attempts. Reload page to try again.");
        return;
      }
      lockUI(`Access Denied (${failedAttempts}/${MAX_FAILED_ATTEMPTS} attempts used).`);
      return;
    }

    unlockUI(hit);
    toast(`Welcome, ${hit.label}`);
  });

  document.getElementById("lock-btn").addEventListener("click", () => {
    sessionStorage.removeItem("hh_sess");
    lockUI();
  });

  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => window.openTab(btn.dataset.view));
  });

  // Admission Form Submit (Current Date Enforced + 11-Digit Phone + Admission Advance & Due)
  document.getElementById("adm-form").addEventListener("submit", async e => {
    e.preventDefault();
    const today = todayISO();
    const admDate = document.getElementById("a-date").value;
    if (admDate !== today) {
      document.getElementById("a-date").value = today;
      return toast("Admissions can only be created on the current date.");
    }

    const phone = document.getElementById("a-phone").value.trim();
    if (!isValid11DigitPhone(phone)) {
      return toast("Phone number must be exactly 11 numeric digits.");
    }

    const cab = document.getElementById("a-cabin").value;
    if (cab !== "General Ward" && occMap()[cab]) return toast(`${cab} is already occupied.`);

    try {
      const cRef = doc(db, "system", "counters");
      const pid = await runTransaction(db, async tx => {
        const snap = await tx.get(cRef);
        const nxt = (snap.exists() && snap.data().patientSeq ? snap.data().patientSeq : 1000) + 1;
        tx.set(cRef, { patientSeq: nxt }, { merge: true });
        return `HH-${nxt}`;
      });

      const rec = {
        patientId: pid,
        date: today,
        patientName: document.getElementById("a-name").value.trim(),
        age: document.getElementById("a-age").value.trim(),
        gender: document.getElementById("a-gender").value,
        phone,
        guardianType: document.getElementById("a-guard-type").value,
        guardian: document.getElementById("a-guard").value.trim(),
        nid: document.getElementById("a-nid").value.trim(),
        address: document.getElementById("a-addr").value.trim(),
        cabin: cab,
        doctor: document.getElementById("a-doc").value.trim(),
        purpose: document.getElementById("a-purp").value,
        advance: Number(document.getElementById("a-adv").value || 0),
        admissionDue: Number(document.getElementById("a-due").value || 0),
        referralName: document.getElementById("a-ref").value.trim(),
        status: "Admitted",
        createdAt: Date.now()
      };

      await setDoc(doc(db, "admissions", pid), rec);
      e.target.reset();
      document.getElementById("a-date").value = today;
      document.getElementById("a-adv").value = 500;
      document.getElementById("a-due").value = 0;
      toast(`Admitted ${pid}`);
      printAdmission(rec);
    } catch (err) {
      console.error(err);
      toast("Save failed.");
    }
  });

  // Admission Due Date filter
  document.getElementById("adm-due-date").addEventListener("change", () => renderAdmissionDueTable(false));
  document.getElementById("adm-due-show-all").addEventListener("click", () => renderAdmissionDueTable(true));

  // Auto-fill patient details only (do not mix admission advance into billing calculation)
  document.getElementById("b-sel-adm").addEventListener("change", e => {
    const a = admissions.find(x => x.patientId === e.target.value);
    if (!a) return;
    document.getElementById("b-pid").value = a.patientId;
    document.getElementById("b-name").value = a.patientName;
    document.getElementById("b-phone").value = a.phone;
    document.getElementById("b-cabin").value = a.cabin;
    document.getElementById("b-rent-type").value = String(a.cabin || "").toLowerCase().includes("cabin") ? "Cabin" : "General";
    document.getElementById("b-doc").value = a.doctor;
    document.getElementById("b-ref").value = a.referralName || "";
    calcBill();
  });

  document.querySelectorAll(".bc").forEach(i => i.addEventListener("input", calcBill));

  // Billing Form Submit (Current Date Enforced)
  document.getElementById("bill-form").addEventListener("submit", async e => {
    e.preventDefault();
    const today = todayISO();
    const billDate = document.getElementById("b-date").value;
    if (billDate !== today) {
      document.getElementById("b-date").value = today;
      return toast("Billing can only be created on the current date.");
    }

    const phone = document.getElementById("b-phone").value.trim();
    if (!isValid11DigitPhone(phone)) {
      return toast("Billing phone number must be 11 numeric digits.");
    }

    const c = calcBill();
    const pid = document.getElementById("b-pid").value.trim() || `OP-${Date.now().toString().slice(-5)}`;
    const billId = `INV-${Date.now().toString().slice(-6)}`;
    const dis = document.getElementById("b-dis").value;
    const rentType = document.getElementById("b-rent-type").value;

    const data = {
      billId,
      patientId: pid,
      date: today,
      patientName: document.getElementById("b-name").value.trim(),
      phone,
      rentType,
      cabin: document.getElementById("b-cabin").value.trim() || rentType,
      doctor: document.getElementById("b-doc").value.trim(),
      purpose: document.getElementById("b-purp").value,
      otName: document.getElementById("b-ot-name").value.trim(),
      fees: {
        rent: Number(document.getElementById("f-rent").value || 0),
        ot: Number(document.getElementById("f-ot").value || 0),
        doctor: Number(document.getElementById("f-doc").value || 0),
        anesthesia: Number(document.getElementById("f-ane").value || 0),
        medicine: Number(document.getElementById("f-med").value || 0),
        service: Number(document.getElementById("f-srv").value || 0),
        nursing: Number(document.getElementById("f-nurs").value || 0),
        misc: Number(document.getElementById("f-misc").value || 0)
      },
      grossTotal: c.sub,
      discount: c.disc,
      netBill: c.net,
      paidNow: c.paid,
      totalPaid: c.paid,
      dueRecovered: 0,
      dueAmount: c.due,
      referralName: document.getElementById("b-ref").value.trim(),
      allocatedCommission: c.alloc,
      netCommission: c.netComm,
      dischargeStatus: dis,
      createdAt: Date.now()
    };

    try {
      await setDoc(doc(db, "bills", billId), data);
      const adm = admissions.find(x => x.patientId === pid);
      if (adm) await updateDoc(doc(db, "admissions", pid), { status: dis, dischargeDate: dis === "Discharged" ? data.date : "" });
      e.target.reset();
      document.getElementById("b-date").value = today;
      calcBill();
      toast(`Invoice ${billId} saved`);
      printInvoice(data);
    } catch (err) {
      console.error(err);
      toast("Bill save error.");
    }
  });

  document.getElementById("due-find-btn").addEventListener("click", () => {
    const q = document.getElementById("due-q").value.trim().toLowerCase();
    const hit = bills.find(b => Number(b.dueAmount || 0) > 0 && (b.patientId.toLowerCase().includes(q) || b.phone.includes(q)));
    if (!hit) return toast("No pending due found.");
    window.pickDue(hit.billId);
  });

  document.getElementById("f-month").addEventListener("change", e => {
    if (!e.target.value) return;
    const r = monthRange(e.target.value);
    document.getElementById("f-from").value = r.first;
    document.getElementById("f-to").value = r.last;
    document.getElementById("f-single").value = "";
    renderHistory();
  });

  document.getElementById("f-full-m").addEventListener("click", () => {
    const r = monthRange(document.getElementById("f-month").value || todayISO().slice(0, 7));
    document.getElementById("f-from").value = r.first;
    document.getElementById("f-to").value = r.last;
    document.getElementById("f-single").value = "";
    renderHistory();
  });

  document.getElementById("f-apply").addEventListener("click", renderHistory);
  document.getElementById("f-single").addEventListener("change", renderHistory);
  document.getElementById("ot-btn").addEventListener("click", renderOT);
  document.getElementById("cm-btn").addEventListener("click", renderComm);
  document.getElementById("ad-btn").addEventListener("click", renderAdmin);
  document.getElementById("csv-btn").addEventListener("click", exportCSV);
}

window.openTab = function (id) {
  document.querySelectorAll(".view-page").forEach(s => s.classList.add("hidden"));
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
  const target = document.getElementById(id);
  if (target) target.classList.remove("hidden");
  const activeTab = document.querySelector(`.tab-btn[data-view="${id}"]`);
  if (activeTab) activeTab.classList.add("active");
};

function calcBill() {
  const sub = ["f-rent", "f-ot", "f-doc", "f-ane", "f-med", "f-srv", "f-nurs", "f-misc"]
    .reduce((sum, id) => sum + Number(document.getElementById(id).value || 0), 0);
  const alloc = Number(document.getElementById("b-comm").value || 0);
  const disc = Number(document.getElementById("b-disc").value || 0);
  const paid = Number(document.getElementById("b-paid").value || 0);

  const netComm = Math.max(0, alloc - disc);
  const net = Math.max(0, sub - disc);
  const due = Math.max(0, net - paid);

  document.getElementById("p-alloc").textContent = `${alloc.toLocaleString()} BDT`;
  document.getElementById("p-disc").textContent = `${disc.toLocaleString()} BDT`;
  document.getElementById("p-net-c").textContent = `${netComm.toLocaleString()} BDT`;

  document.getElementById("s-sub").textContent = `${sub.toLocaleString()} BDT`;
  document.getElementById("s-disc").textContent = `- ${disc.toLocaleString()} BDT`;
  document.getElementById("s-net").textContent = `${net.toLocaleString()} BDT`;
  document.getElementById("s-paid").textContent = `${paid.toLocaleString()} BDT`;
  document.getElementById("s-due").textContent = `${due.toLocaleString()} BDT`;

  return { sub, alloc, disc, netComm, net, paid, due };
}

// Admission Due Table by Date (or All)
function renderAdmissionDueTable(showAll = false) {
  const selDate = document.getElementById("adm-due-date").value;
  const tb = document.getElementById("adm-due-tbody");

  const list = admissions.filter(a => {
    if (a.status === "Cancelled") return false;
    const dueVal = Number(a.admissionDue || 0);
    if (!showAll && selDate && a.date !== selDate) return false;
    return dueVal > 0 || Boolean(a.duePaidAt);
  });

  if (!list.length) {
    tb.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#64748b;">No admission due records found for selected date.</td></tr>`;
    return;
  }

  tb.innerHTML = list.map(a => {
    const dueVal = Number(a.admissionDue || 0);
    return `
      <tr>
        <td>${a.date}</td>
        <td>
          ${dueVal > 0
            ? `<button type="button" class="btn btn-teal" style="padding:4px 10px;font-size:12px;" onclick="pickAdmissionDue('${a.patientId}')">${a.patientId}</button>`
            : `<strong>${a.patientId}</strong> <span class="badge b-green">Settled</span>`}
        </td>
        <td>${a.patientName}</td>
        <td><strong>${a.referralName || "Direct"}</strong></td>
        <td>${a.phone}</td>
        <td>${Number(a.advance || 0).toLocaleString()} BDT</td>
        <td><strong style="color:#b91c1c;">${dueVal.toLocaleString()} BDT</strong></td>
        <td><small>${a.duePaidAt ? `Paid ${Number(a.lastAdmDuePaid || 0).toLocaleString()} BDT on ${a.duePaidAt}` : "Pending"}</small></td>
      </tr>
    `;
  }).join("");
}

window.pickAdmissionDue = function (pid) {
  const a = admissions.find(x => x.patientId === pid);
  if (!a || Number(a.admissionDue || 0) <= 0) return;

  const panel = document.getElementById("adm-due-pay-panel");
  panel.classList.remove("hidden");
  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;align-items:center;">
      <div>
        <h4 style="font-size:15px;font-weight:800;">${a.patientName} (${a.patientId})</h4>
        <p style="font-size:12.5px;color:#334155;">Referral / Due Name: <strong>${a.referralName || "Direct"}</strong> &bull; Admission Date: <strong>${a.date}</strong></p>
        <p style="font-size:14px;color:#b91c1c;font-weight:800;margin-top:3px;">Current Admission Due: ${Number(a.admissionDue).toLocaleString()} BDT</p>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <input type="number" id="adm-due-pay-amt" value="${a.admissionDue}" min="1" max="${a.admissionDue}" style="padding:8px 10px;border:1.5px solid #cbd5e1;border-radius:9px;width:135px;font-weight:700;" />
        <button type="button" class="btn btn-teal" onclick="payAdmissionDue('${a.patientId}')">Mark Due Paid</button>
      </div>
    </div>
  `;
};

window.payAdmissionDue = async function (pid) {
  const a = admissions.find(x => x.patientId === pid);
  if (!a) return;
  const amt = Number(document.getElementById("adm-due-pay-amt").value || 0);
  const curDue = Number(a.admissionDue || 0);
  if (amt <= 0 || amt > curDue) return toast("Invalid admission due payment amount.");

  const newDue = Math.max(0, curDue - amt);
  const newAdvance = Number(a.advance || 0) + amt;
  const paidStamp = nowTimeStr();

  try {
    await updateDoc(doc(db, "admissions", pid), {
      admissionDue: newDue,
      advance: newAdvance,
      lastAdmDuePaid: amt,
      duePaidAt: paidStamp,
      duePaidBy: activeUser?.label || "Staff"
    });
    document.getElementById("adm-due-pay-panel").classList.add("hidden");
    toast(`Admission due of ${amt} BDT paid & added to main Admission Advance balance.`);
  } catch (err) {
    console.error(err);
    toast("Failed to update admission due.");
  }
};

function renderDueTable() {
  const tb = document.getElementById("due-tbody");
  const list = bills.filter(b => Number(b.dueAmount || 0) > 0);
  if (!list.length) {
    tb.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#64748b;">No pending dues.</td></tr>`;
    return;
  }
  tb.innerHTML = list.map(b => `
    <tr>
      <td><strong>${b.patientId}</strong><br><small>${b.billId}</small></td>
      <td>${b.patientName}</td>
      <td>${b.phone}</td>
      <td>${Number(b.netBill).toLocaleString()} BDT</td>
      <td>${Number(b.totalPaid).toLocaleString()} BDT</td>
      <td><strong style="color:#b45309;">${Number(b.dueAmount).toLocaleString()} BDT</strong></td>
      <td><button class="btn btn-teal" style="padding:6px 11px;font-size:12px;" onclick="pickDue('${b.billId}')">Collect</button></td>
    </tr>
  `).join("");
}

window.pickDue = function (billId) {
  const b = bills.find(x => x.billId === billId);
  if (!b) return;
  const box = document.getElementById("due-box");
  box.classList.remove("hidden");
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;align-items:center;">
      <div>
        <strong>${b.patientName} (${b.patientId})</strong> — Due: <strong style="color:#b45309;">${b.dueAmount} BDT</strong>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <input type="number" id="due-pay-val" value="${b.dueAmount}" max="${b.dueAmount}" min="1" style="padding:8px 10px;border:1.5px solid #cbd5e1;border-radius:9px;width:130px;font-weight:700;" />
        <button type="button" class="btn btn-teal" onclick="payDue('${b.billId}')">Confirm Paid</button>
      </div>
    </div>
  `;
};

window.payDue = async function (billId) {
  const b = bills.find(x => x.billId === billId);
  if (!b) return;
  const amt = Number(document.getElementById("due-pay-val").value || 0);
  if (amt <= 0 || amt > Number(b.dueAmount)) return toast("Invalid due amount.");

  const prevPaid = Number(b.totalPaid || 0);
  const newPaid = prevPaid + amt;
  const newDue = Math.max(0, Number(b.dueAmount) - amt);
  const newRec = Number(b.dueRecovered || 0) + amt;

  try {
    await updateDoc(doc(db, "bills", billId), {
      totalPaid: newPaid,
      dueAmount: newDue,
      dueRecovered: newRec,
      lastDuePaidAt: nowTimeStr()
    });
    document.getElementById("due-box").classList.add("hidden");
    toast(`Due ${amt} BDT collected.`);
    printDueReceipt({ ...b, prevPaid, duePaidNow: amt, totalPaid: newPaid, dueAmount: newDue });
  } catch (err) {
    console.error(err);
    toast("Failed to update due.");
  }
};

function inRange(d, from, to, single = "") {
  if (!d) return false;
  if (single) return d === single;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

function renderHistory() {
  const from = document.getElementById("f-from").value;
  const to = document.getElementById("f-to").value;
  const single = document.getElementById("f-single").value;
  const rows = bills.filter(b => inRange(b.date, from, to, single));
  const tb = document.getElementById("hist-tbody");

  if (!rows.length) {
    tb.innerHTML = `<tr><td colspan="10" style="text-align:center;color:#64748b;">No records for selected date.</td></tr>`;
    return;
  }

  tb.innerHTML = rows.map(b => {
    const hasDue = Number(b.dueAmount || 0) > 0;
    return `
      <tr>
        <td>${b.date}</td>
        <td><strong>${b.patientId}</strong></td>
        <td>${b.patientName}</td>
        <td>${b.rentType || "Rent"} &bull; ${b.purpose}${b.otName ? ` (${b.otName})` : ""}</td>
        <td><strong>${Number(b.netBill).toLocaleString()}</strong></td>
        <td>${Number(b.discount).toLocaleString()}</td>
        <td>${Number(b.totalPaid).toLocaleString()}</td>
        <td>${Number(b.dueAmount).toLocaleString()}</td>
        <td><span class="badge ${hasDue ? "b-amber" : "b-green"}">${hasDue ? "Due" : "Paid"}</span></td>
        <td><button class="btn btn-light" style="padding:5px 10px;" onclick="reprint('${b.billId}')"><i class="fa-solid fa-print"></i></button></td>
      </tr>
    `;
  }).join("");
}

function renderOT() {
  const from = document.getElementById("ot-from").value;
  const to = document.getElementById("ot-to").value;
  const rows = bills.filter(b => inRange(b.date, from, to));
  let otCnt = 0, otRev = 0, totRev = 0;
  rows.forEach(b => {
    const f = Number(b.fees?.ot || 0);
    if (b.otName || f > 0) otCnt++;
    otRev += f;
    totRev += Number(b.netBill || 0);
  });
  document.getElementById("ot-c1").textContent = otCnt;
  document.getElementById("ot-c2").textContent = rows.length;
  document.getElementById("ot-c3").textContent = `${otRev.toLocaleString()} BDT`;
  document.getElementById("ot-c4").textContent = `${totRev.toLocaleString()} BDT`;

  document.getElementById("ot-tbody").innerHTML = rows.map(b => `
    <tr>
      <td>${b.date}</td>
      <td>${b.patientId}</td>
      <td>${b.patientName}</td>
      <td>${b.purpose}</td>
      <td><strong>${b.otName || "Medical / Non-OT"}</strong></td>
      <td>${b.doctor}</td>
      <td>${Number(b.fees?.ot || 0).toLocaleString()} BDT</td>
      <td><strong>${Number(b.netBill).toLocaleString()} BDT</strong></td>
    </tr>
  `).join("");
}

function renderComm() {
  const from = document.getElementById("cm-from").value;
  const to = document.getElementById("cm-to").value;
  const rows = bills.filter(b => inRange(b.date, from, to) && (b.referralName || Number(b.allocatedCommission || 0) > 0));
  let alloc = 0, disc = 0, net = 0;
  rows.forEach(b => {
    alloc += Number(b.allocatedCommission || 0);
    disc += Number(b.discount || 0);
    net += Number(b.netCommission || 0);
  });
  document.getElementById("cm-s1").textContent = `${alloc.toLocaleString()} BDT`;
  document.getElementById("cm-s2").textContent = `${disc.toLocaleString()} BDT`;
  document.getElementById("cm-s3").textContent = `${net.toLocaleString()} BDT`;
  document.getElementById("cm-s4").textContent = rows.length;

  document.getElementById("cm-tbody").innerHTML = rows.map(b => `
    <tr>
      <td>${b.date}</td>
      <td>${b.patientId}</td>
      <td>${b.patientName}</td>
      <td><strong>${b.referralName || "Direct"}</strong></td>
      <td>${Number(b.grossTotal).toLocaleString()} BDT</td>
      <td>${Number(b.allocatedCommission).toLocaleString()} BDT</td>
      <td style="color:#e11d48;">- ${Number(b.discount).toLocaleString()} BDT</td>
      <td><strong style="color:#6d28d9;">${Number(b.netCommission).toLocaleString()} BDT</strong></td>
    </tr>
  `).join("");
}

function renderAdmin() {
  const from = document.getElementById("ad-from").value;
  const to = document.getElementById("ad-to").value;
  const adms = admissions.filter(a => inRange(a.date, from, to) && a.status !== "Cancelled");
  const bList = bills.filter(b => inRange(b.date, from, to));

  let admAdvSum = 0, cash = 0, comm = 0;
  adms.forEach(a => { admAdvSum += Number(a.advance || 0); });
  bList.forEach(b => {
    cash += Number(b.totalPaid || 0);
    comm += Number(b.netCommission || 0);
  });

  document.getElementById("ad-s1").textContent = adms.length;
  document.getElementById("ad-s-adv").textContent = `${admAdvSum.toLocaleString()} BDT`;
  document.getElementById("ad-s3").textContent = `${cash.toLocaleString()} BDT`;
  document.getElementById("ad-s4").textContent = `${Math.max(0, cash - comm).toLocaleString()} BDT`;

  document.getElementById("ad-adm-tbody").innerHTML = adms.map(a => `
    <tr>
      <td>${a.date}</td>
      <td><strong>${a.patientId}</strong></td>
      <td>${a.patientName}</td>
      <td>${a.guardian || "N/A"} (${a.guardianType || "Guardian"})<br><small>NID: ${a.nid || "N/A"}</small></td>
      <td>${a.cabin}</td>
      <td><strong>${Number(a.advance || 0).toLocaleString()} BDT</strong> (Due: ${Number(a.admissionDue || 0).toLocaleString()})</td>
      <td><span class="badge b-blue">${a.status}</span></td>
      <td>
        <button class="btn btn-danger" style="padding:4px 10px;font-size:11.5px;" onclick="cancelAdmissionOnly('${a.patientId}')">
          <i class="fa-solid fa-ban"></i> Cancel Admission
        </button>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="8" style="text-align:center;">No admission records in range.</td></tr>`;

  document.getElementById("ad-bill-tbody").innerHTML = bList.map(b => `
    <tr>
      <td>${b.date}</td>
      <td><strong>${b.billId}</strong><br><small>${b.patientId}</small></td>
      <td>${b.patientName}</td>
      <td>${b.purpose}${b.otName ? ` (${b.otName})` : ""}</td>
      <td><strong>${Number(b.netBill).toLocaleString()}</strong></td>
      <td>${Number(b.totalPaid).toLocaleString()}</td>
      <td>${Number(b.dueAmount).toLocaleString()}</td>
      <td>
        <button class="btn btn-danger" style="padding:4px 10px;font-size:11.5px;" onclick="removeBillOnly('${b.billId}')">
          <i class="fa-solid fa-trash"></i> Remove Bill
        </button>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="8" style="text-align:center;">No billing records in range.</td></tr>`;
}

window.cancelAdmissionOnly = async function (pid) {
  if (activeUser?.role !== "Admin") return;
  if (!confirm(`Cancel Admission ${pid}? This will cancel the admission & release the cabin.`)) return;
  await updateDoc(doc(db, "admissions", pid), { status: "Cancelled", advance: 0, admissionDue: 0 });
  toast(`Admission ${pid} cancelled.`);
};

window.removeBillOnly = async function (billId) {
  if (activeUser?.role !== "Admin") return;
  if (!confirm(`Remove Bill ${billId}? Billing totals and due will automatically adjust.`)) return;
  await deleteDoc(doc(db, "bills", billId));
  toast(`Bill ${billId} removed.`);
};

function exportCSV() {
  const from = document.getElementById("ad-from").value;
  const to = document.getElementById("ad-to").value;
  const rows = bills.filter(b => inRange(b.date, from, to));
  const head = ["Date", "BillID", "PatientID", "PatientName", "Phone", "RentType", "Purpose", "OT", "Gross", "Discount", "NetBill", "Paid", "Due", "Referral", "NetCommission"];
  const lines = [head.join(",")];
  rows.forEach(b => lines.push([
    b.date, b.billId, b.patientId, `"${b.patientName}"`, b.phone, `"${b.rentType || ""}"`, `"${b.purpose}"`,
    `"${b.otName || ""}"`, b.grossTotal, b.discount, b.netBill, b.totalPaid, b.dueAmount,
    `"${b.referralName || ""}"`, b.netCommission
  ].join(",")));
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `Happy_Hospital_${from}_to_${to}.csv`;
  a.click();
}

function printHead(title, ref, dt) {
  return `
    <div class="s-head">
      <div class="s-head-left">
        <img src="./logo.png" alt="Logo" onerror="this.style.display='none'" />
        <div>
          <div style="font-size:19px;font-weight:800;line-height:1.25;">Happy Hospital &amp;<br />Diagnostic Center</div>
          <div style="font-size:12.5px;color:#334155;">West Khabaspur, Faridpur</div>
        </div>
      </div>
      <div style="text-align:right;font-size:12px;">
        <div style="background:#0f172a;color:#fff;padding:3px 10px;border-radius:4px;font-weight:700;display:inline-block;margin-bottom:4px;">${title}</div>
        <div><strong>Contact:</strong> 01719-583975 &amp; 01723-692028</div>
        <div><strong>Ref:</strong> ${ref} &bull; <strong>Date:</strong> ${dt}</div>
      </div>
    </div>
  `;
}

function printFoot() {
  return `
    <div class="s-sigs">
      <div class="s-sig">Patient / Guardian Signature</div>
      <div class="s-sig">Authorized Signature</div>
    </div>
    <div class="s-credit">Software Developed by Sohel Digital Agency</div>
  `;
}

function printAdmission(a) {
  openPrint(`
    ${printHead("ADMISSION SLIP", a.patientId, a.date)}
    <div class="s-grid">
      <div><strong>Patient ID:</strong> ${a.patientId}</div>
      <div><strong>Cabin:</strong> ${a.cabin}</div>
      <div><strong>Name:</strong> ${a.patientName}</div>
      <div><strong>Age / Gender:</strong> ${a.age} / ${a.gender}</div>
      <div><strong>Mobile:</strong> ${a.phone}</div>
      <div><strong>Guardian (${a.guardianType || "Guardian"}):</strong> ${a.guardian || "N/A"}</div>
      <div><strong>NID:</strong> ${a.nid || "N/A"}</div>
      <div><strong>Department:</strong> ${a.purpose}</div>
      <div><strong>Address:</strong> ${a.address}</div>
      <div><strong>Doctor:</strong> ${a.doctor}</div>
    </div>
    <table class="s-table">
      <thead><tr><th>Admission Payment Details</th><th class="num-r">Amount (BDT)</th></tr></thead>
      <tbody>
        <tr><td>Admission Advance Paid</td><td class="num-r"><strong>${Number(a.advance || 0).toLocaleString()} BDT</strong></td></tr>
        <tr><td>Admission Due Amount</td><td class="num-r"><strong>${Number(a.admissionDue || 0).toLocaleString()} BDT</strong></td></tr>
      </tbody>
    </table>
    ${printFoot()}
  `);
}

function printInvoice(b) {
  const items = [
    [`Rent Charge (${b.rentType || "Cabin/General"})`, b.fees?.rent],
    ["OT / Operation Charge", b.fees?.ot],
    ["Doctor / Surgeon Fee", b.fees?.doctor],
    ["Anesthesia Fee", b.fees?.anesthesia],
    ["Medicine", b.fees?.medicine],
    ["Lab & Investigation", b.fees?.service],
    ["Nursing & Ward Service", b.fees?.nursing],
    ["Oxygen / Nebulizer / Misc.", b.fees?.misc]
  ].filter(([, v]) => Number(v || 0) > 0)
    .map(([k, v], i) => `<tr><td>${i + 1}</td><td>${k}</td><td class="num-r">${Number(v).toLocaleString()} BDT</td></tr>`).join("");

  openPrint(`
    ${printHead("IPD INVOICE", b.billId, b.date)}
    <div class="s-grid">
      <div><strong>Patient ID:</strong> ${b.patientId}</div>
      <div><strong>Rent Type / Ward:</strong> ${b.rentType || "Cabin"} (${b.cabin})</div>
      <div><strong>Name:</strong> ${b.patientName}</div>
      <div><strong>Mobile:</strong> ${b.phone}</div>
      <div><strong>Doctor:</strong> ${b.doctor}</div>
      <div><strong>Status:</strong> ${b.dischargeStatus}</div>
      ${b.otName ? `<div style="grid-column:1/-1;"><strong>Procedure / OT:</strong> ${b.otName}</div>` : ""}
    </div>
    <table class="s-table">
      <thead><tr><th style="width:45px;">SL</th><th>Particulars</th><th class="num-r">Amount (BDT)</th></tr></thead>
      <tbody>${items || `<tr><td>1</td><td>Hospital IPD Charges</td><td class="num-r">${Number(b.grossTotal).toLocaleString()} BDT</td></tr>`}</tbody>
    </table>
    <div class="s-tot-wrap">
      <table class="s-tot">
        <tr><td>Subtotal</td><td>${Number(b.grossTotal).toLocaleString()} BDT</td></tr>
        <tr><td>Discount</td><td>- ${Number(b.discount).toLocaleString()} BDT</td></tr>
        <tr><td><strong>Net Bill</strong></td><td><strong>${Number(b.netBill).toLocaleString()} BDT</strong></td></tr>
        <tr><td>Paid Now</td><td>${Number(b.paidNow).toLocaleString()} BDT</td></tr>
        <tr><td>Total Paid</td><td>${Number(b.totalPaid).toLocaleString()} BDT</td></tr>
        <tr><td><strong>Current Due</strong></td><td><strong>${Number(b.dueAmount).toLocaleString()} BDT</strong></td></tr>
      </table>
    </div>
    ${printFoot()}
  `);
}

function printDueReceipt(b) {
  openPrint(`
    ${printHead("DUE RECEIPT", b.billId, todayISO())}
    <div class="s-grid">
      <div><strong>Patient ID:</strong> ${b.patientId}</div>
      <div><strong>Invoice:</strong> ${b.billId}</div>
      <div><strong>Name:</strong> ${b.patientName}</div>
      <div><strong>Mobile:</strong> ${b.phone}</div>
    </div>
    <table class="s-table">
      <thead><tr><th>Summary</th><th class="num-r">Amount (BDT)</th></tr></thead>
      <tbody>
        <tr><td>Total Billing</td><td class="num-r">${Number(b.netBill).toLocaleString()} BDT</td></tr>
        <tr><td>Previous Paid</td><td class="num-r">${Number(b.prevPaid).toLocaleString()} BDT</td></tr>
        <tr><td><strong>Due Paid</strong></td><td class="num-r"><strong>${Number(b.duePaidNow).toLocaleString()} BDT</strong></td></tr>
        <tr><td>Total Paid</td><td class="num-r">${Number(b.totalPaid).toLocaleString()} BDT</td></tr>
        <tr><td><strong>Remaining Due</strong></td><td class="num-r"><strong>${Number(b.dueAmount).toLocaleString()} BDT</strong></td></tr>
      </tbody>
    </table>
    ${printFoot()}
  `);
}

window.reprint = function (billId) {
  const b = bills.find(x => x.billId === billId);
  if (b) printInvoice(b);
};

function openPrint(html) {
  document.getElementById("print-content").innerHTML = html;
  document.getElementById("print-modal").classList.remove("hidden");
}

window.closePrint = function () {
  document.getElementById("print-modal").classList.add("hidden");
};

function toast(msg) {
  const w = document.getElementById("toast-wrap");
  const d = document.createElement("div");
  d.className = "toast-msg";
  d.textContent = msg;
  w.appendChild(d);
  setTimeout(() => d.remove(), 3200);
}