// Parlementer — halaman Bank Pemain (v7.0.71).
// Dipindah dari ROUTES.transfer (aturan app.js dibekukan 1 Des 2026):
// panel pemilik bank + form pendirian tinggal di #/bank; #/transfer tetap
// untuk pilih bank + transfer + deposito + pinjaman.
// Menu "🏦 Bank" di drawer Ekonomi muncul untuk semua pemain (level 1+),
// tapi halaman terkunci di bawah Level 10 (pesan syarat jelas, tanpa form);
// tiap negara max 4 bank pemain (perintah pemilik 2 Des 2026).
// Fungsi ini memakai global klasik bersama (api, t, page, esc, fmt,
// fmtMoney, ME, $, $$, post, toast, route, refreshMe) seperti modul
// shares-ui.js dan inventory-ui.js.
async function renderBankPage() {
  const bankListRes = await api('/api/bank/list').catch(() => ({ banks: [], myBank: 'parlementer' }));
  const myBankRes = await api('/api/bank/mine').catch(() => null);
  const me = ME?.citizen || {};
  const level = Number(me.level || 0);
  const locked = level < 10;
  const myPlayerBank = myBankRes?.bank || null;
  const allBanks = bankListRes.banks || [];
  const myBankCode = bankListRes.myBank || 'parlementer';
  const myCountryId = bankListRes.myCountryId ?? null;
  const myCountryName = bankListRes.myCountryName || null;
  const myCountryLimit = bankListRes.myCountryBankLimit || 4;
  // Hitung dari daftar bila server tidak mengirim hitungan (defensif).
  const myCountryCount = bankListRes.myCountryBankCount ?? (myCountryId === null ? 0
    : allBanks.filter((b) => b.kind === 'player' && Number(b.country_id) === Number(myCountryId)).length);
  const countryFull = myCountryId !== null && myCountryCount >= myCountryLimit;
  const myCode = ME.regionCurrency?.code || null;
  const myCurCode = bankListRes.curCode || 'Rp';
  const fmtBankLocal = (cur, amt, code) => (cur === 'idr' ? `${fmt(amt, 2)} ${code || myCurCode}` : `${fmt(amt, 2)} emas`);
  const fmtDate = (ms) => new Date(ms).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  // Judul halaman = nama bank bila sudah punya bank (perintah pemilik).
  const title = myPlayerBank ? `🏦 ${esc(myPlayerBank.name)}` : t('bank.title');
  $('#page').innerHTML = page(title, t('bank.sub'), `
  <div class="stat-grid">
    <div class="stat-cell"><div class="stat-label">💰 ${myCode ? 'Uang Daerahmu' : 'Rupiahmu'}</div><div class="stat-num">${fmtMoney(me.usd, myCode)}</div><div class="stat-sub">saldo ${myCode || 'Rupiah'}</div></div>
    <div class="stat-cell"><div class="stat-label">💎 Emasmu</div><div class="stat-num gold">${fmt(me.gold, 2)}</div><div class="stat-sub">saldo emas</div></div>
    <div class="stat-cell"><div class="stat-label">🏦 ${t('bank.countrySlots')}</div><div class="stat-num">${myCountryId === null ? '—' : `${myCountryCount}/${myCountryLimit}`}</div><div class="stat-sub">${myCountryName ? esc(myCountryName) : t('bank.noCountryShort')}</div></div>
  </div>
  ${locked ? `<div class="panel"><h3>🔒 ${t('bank.lockedTitle')}</h3>
    <p class="muted small">${t('bank.lockedDesc')} (kamu Level ${fmt(level)})</p>
    <p class="small">Syarat mendirikan bank: <b>Level 10</b> · <b>500 emas</b> · satu pemain max 1 bank · tiap negara max 4 bank pemain.</p>
  </div>` : ''}
  <div class="panel"><h3>🏦 ${t('bank.list')} — ${t('bank.myBank')}: <b>${esc((allBanks.find((b) => b.code === myBankCode) || {}).name || myBankCode)}</b></h3>
    <p class="muted small">Saldo Rupiah + emasmu disimpan di bank pilihanmu. Pindah bank gratis, instan — saldonya ikut pindah. Penabung di bank pemain mendapat bunga tabungan harian (dibayar dari saldo pemilik bank).</p>
    ${allBanks.map((b) => `<div class="kv"><span class="k"><b>${esc(b.name)}</b> ${b.kind === 'player' ? `· 👤 ${esc(b.owner_name || '')}` : '· 🏛️ SISTEM'}<br><span class="muted small">${b.savings_rate === null || b.savings_rate === undefined ? 'Tabungan: — (pakai deposito berjangka)' : `Tabungan ${fmt(b.savings_rate * 100, 2)}%/30 hari`} · Pinjaman 7h ${fmt(b.loan_rates[7] * 100, 2)}% / 14h ${fmt(b.loan_rates[14] * 100, 2)}% / 30h ${fmt(b.loan_rates[30] * 100, 2)}%<br>${t('bank.depositors')}: ${b.depositors} · ${t('bank.totalDeposits')}: ${fmtBankLocal('idr', b.deposits_idr_local ?? b.deposits_idr)} · ${fmt(b.deposits_gold, 2)} emas</span></span>
      <span class="v">${b.code === myBankCode ? '✅ ' + t('bank.myBank') : (locked ? '' : `<button class="btn-gold btn-sm" data-bank-pick="${esc(b.code)}">${t('bank.choose')}</button>`)}</span></div>`).join('')}
  </div>
  ${myPlayerBank ? `<div class="panel"><h3>🏦 ${t('bank.mine')} — ${esc(myPlayerBank.name)}</h3>
    <div class="kv"><span class="k">${t('bank.savingsRate')}: <b>${fmt(myPlayerBank.savings_rate * 100, 2)}%</b> · ${t('bank.loanRate')}: <b>${fmt(myPlayerBank.loan_rate * 100, 2)}%</b><br><span class="muted small">${t('bank.interestEarned')}: ${fmtBankLocal('idr', myPlayerBank.interest_earned_idr_local ?? myPlayerBank.interest_earned_idr)} · ${fmt(myPlayerBank.interest_earned_gold, 2)} emas · ${t('bank.interestPaid')}: ${fmtBankLocal('idr', myPlayerBank.interest_paid_idr_local ?? myPlayerBank.interest_paid_idr)} · ${fmt(myPlayerBank.interest_paid_gold, 2)} emas · ${t('bank.feeEarned')}: ${fmtBankLocal('idr', myPlayerBank.fee_earned_idr_local ?? myPlayerBank.fee_earned_idr)} · ${fmt(myPlayerBank.fee_earned_gold, 2)} emas · ${t('bank.totalDeposits')}: ${fmtBankLocal('idr', myBankRes.deposits_idr_local ?? myBankRes.deposits_idr)} · ${fmt(myBankRes.deposits_gold, 2)} emas</span></span></div>
    <div class="row">
      <label>${t('bank.savingsRate')} (%)<input id="bk-sav" type="number" min="0" step="0.1" value="${fmt(myPlayerBank.savings_rate * 100, 2)}"></label>
      <label>${t('bank.loanRate')} (%)<input id="bk-loan" type="number" min="0" step="0.1" value="${fmt(myPlayerBank.loan_rate * 100, 2)}"></label>
      <button class="btn-gold" id="btn-bk-rates">SIMPAN BUNGA</button>
    </div>
    <p class="muted small">Perubahan bunga hanya berlaku untuk pinjaman/tabungan baru. Bunga tabungan penabung dibayar dari saldomu — jaga saldo cukup.</p>
    <h4 style="margin:10px 0 6px">${t('bank.depositors')} (${(myBankRes.depositors || []).length})</h4>
    ${(myBankRes.depositors || []).length ? myBankRes.depositors.map((d) => `<div class="kv"><span class="k">${esc(d.username)} (${d.plId})</span><span class="v">${fmtBankLocal('idr', d.usd, d.curCode)} · ${fmt(d.gold, 2)} emas</span></div>`).join('') : '<p class="muted">Belum ada penabung.</p>'}
    <h4 style="margin:10px 0 6px">Pinjaman di bankku (${(myBankRes.loans || []).length})</h4>
    ${(myBankRes.loans || []).length ? myBankRes.loans.map((x) => `<div class="kv"><span class="k">${esc(x.borrower_name)} (${x.borrower_plId}) · ${fmtBankLocal(x.currency, x.principalLocal ?? x.principal)} · ${x.term_days} hari · bunga ${fmt(x.rate * 100, 2)}%</span><span class="v">${x.status === 'repaid' ? '✅ ' + t('bank.repaid') : x.status === 'overdue' ? '⚠️ ' + t('bank.overdue') : '⏳ ' + t('bank.active')}<br><span class="muted small">${t('bank.due')} ${fmtDate(x.due_at)}</span></span></div>`).join('') : '<p class="muted">Belum ada pinjaman.</p>'}
    <h4 style="margin:10px 0 6px">📜 Riwayat Transaksi</h4>
    <p class="muted small">Semua transfer, deposito, dan pinjaman yang melewati bankmu — terbaru dulu.</p>
    <div class="row">
      <button class="btn-gold btn-sm" data-bk-hist="all">Semua</button>
      <button class="btn-sm" data-bk-hist="transfer">Transfer</button>
      <button class="btn-sm" data-bk-hist="deposit">Deposito</button>
      <button class="btn-sm" data-bk-hist="loan">Pinjaman</button>
    </div>
    <div id="bk-hist"><p class="muted">Memuat riwayat…</p></div>
  </div>` : (locked ? '' : (myCountryId === null ? `<div class="panel"><h3>🏦 ${t('bank.found')}</h3>
    <p class="muted small">${t('bank.noCountry')}</p>
  </div>` : `<div class="panel"><h3>🏦 ${t('bank.found')}</h3>
    <p class="muted small">Biaya pendirian <b>500 emas</b> — satu pemain max 1 bank. Kamu atur bunga tabungan + bunga pinjaman sendiri (tanpa batas atas; min 0% per 30 hari), dan untung dari selisihnya. Pemain lain bisa memilih bankmu sebagai bank pilihan + menabung di sana.</p>
    <p class="small">🏳️ ${t('bank.countrySlots')}: <b>${myCountryCount}/${myCountryLimit}</b>${myCountryName ? ` · ${esc(myCountryName)}` : ''}</p>
    ${countryFull ? `<p class="warn">⚠️ ${t('bank.countryFull')}</p>` : ''}
    <div class="row">
      <label>${t('bank.name')}<input id="bk-name" maxlength="30" placeholder="cth: Bank Nusantara Jaya"></label>
      <label>${t('bank.savingsRate')} (%)<input id="bk-sav-new" type="number" min="0" step="0.1" value="1"></label>
      <label>${t('bank.loanRate')} (%)<input id="bk-loan-new" type="number" min="0" step="0.1" value="8"></label>
    </div>
    <button class="btn-gold" id="btn-bk-found" style="margin-top:10px" ${countryFull ? 'disabled' : ''}>${t('bank.found')} (500 emas)</button>
  </div>`))}
  ${ME?.citizen?.is_admin ? `<div class="panel"><h3>🏦 Riwayat Bank (Admin)</h3>
    <p class="muted small">Admin bisa melihat riwayat transaksi semua bank — transfer, deposito, dan pinjaman.</p>
    <div class="row">
      <select id="bk-admin-bank">${allBanks.map((b) => `<option value="${esc(b.code)}">${esc(b.name)}${b.kind === 'player' ? ` (👤 ${esc(b.owner_name || '')})` : ' (sistem)'}</option>`).join('')}</select>
      <button class="btn-gold btn-sm" id="btn-bk-admin-hist">LIHAT RIWAYAT</button>
    </div>
    <div id="bk-admin-hist"></div>
  </div>` : ''}
  `);
  // --- Pilih bank (dipindah dari #/transfer — sama persis) ---
  $$('[data-bank-pick]').forEach((b) => b.onclick = async () => {
    try {
      const r = await post('/api/bank/choose', { bank_code: b.dataset.bankPick });
      toast(`Bank pilihanmu sekarang: ${r.bank_name}. Saldo ikut pindah ke bank itu.`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  });
  // --- Dirikan bank (dipindah dari #/transfer — sama persis) ---
  const btnFound = $('#btn-bk-found');
  if (btnFound) btnFound.onclick = async () => {
    const name = $('#bk-name').value.trim();
    if (!name) { toast('Tulis nama bank dulu.'); return; }
    if (!confirm(`Dirikan bank "${name}"? Biaya 500 emas.`)) return;
    try {
      const r = await post('/api/bank/found', { name, savings_rate: Number($('#bk-sav-new').value) / 100, loan_rate: Number($('#bk-loan-new').value) / 100 });
      toast(`Bank ${r.name} resmi berdiri!`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  };
  // --- Ubah bunga bank sendiri (dipindah dari #/transfer — sama persis) ---
  const btnRates = $('#btn-bk-rates');
  if (btnRates) btnRates.onclick = async () => {
    try {
      await post('/api/bank/rates', { savings_rate: Number($('#bk-sav').value) / 100, loan_rate: Number($('#bk-loan').value) / 100 });
      toast('Bunga bank diperbarui (berlaku untuk pinjaman/tabungan baru).');
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  };
  // --- Riwayat transaksi bank (v8.0.48) — dipakai panel pemilik + panel admin ---
  const histStatus = { pending: '⏳ Tertunda', delivered: '✅ Terkirim', active: '⏳ Aktif', repaid: '✅ Lunas', overdue: '⚠️ Telat', closed: '✅ Ditutup', withdrawn: '↩️ Ditarik' };
  const histRow = (x) => {
    const when = fmtDate(x.created_at);
    if (x.kind === 'transfer') return `<div class="kv"><span class="k">🔁 ${esc(x.sender_name)} (${x.sender_plId}) → ${esc(x.receiver_name)} (${x.receiver_plId})<br><span class="muted small">${fmtBankLocal(x.currency, x.amount)} · fee ${fmt(x.fee, 2)}${x.speed_fee ? ` · kilat ${fmt(x.speed_fee, 2)}` : ''} · ${when}</span></span><span class="v">${histStatus[x.status] || esc(x.status)}</span></div>`;
    if (x.kind === 'deposit') return `<div class="kv"><span class="k">💰 Deposito — ${esc(x.citizen_name)} (${x.citizen_plId})<br><span class="muted small">${fmtBankLocal(x.currency, x.amount)} · ${x.term_days} hari · bunga ${fmt(x.rate * 100, 2)}% · ${when}</span></span><span class="v">${histStatus[x.status] || esc(x.status)}</span></div>`;
    return `<div class="kv"><span class="k">🏦 Pinjaman — ${esc(x.borrower_name)} (${x.borrower_plId})<br><span class="muted small">pokok ${fmtBankLocal(x.currency, x.principal)} · ${x.term_days} hari · bunga ${fmt(x.rate * 100, 2)}% · ${when}</span></span><span class="v">${histStatus[x.status] || esc(x.status)}</span></div>`;
  };
  const loadBankHistory = async (code, type, el) => {
    if (!el) return;
    el.innerHTML = '<p class="muted">Memuat riwayat…</p>';
    try {
      const r = await api(`/api/bank/${encodeURIComponent(code)}/transactions?type=${encodeURIComponent(type || 'all')}`);
      const list = r.transactions || [];
      el.innerHTML = list.length ? list.map(histRow).join('') : '<p class="muted">Belum ada transaksi di bank ini.</p>';
    } catch (e) { el.innerHTML = `<p class="warn">⚠️ ${esc(e.message || 'Gagal memuat riwayat.')}</p>`; }
  };
  let histType = 'all';
  const histEl = $('#bk-hist');
  if (histEl && myPlayerBank) {
    loadBankHistory(myPlayerBank.code, histType, histEl);
    $$('[data-bk-hist]').forEach((b) => b.onclick = () => {
      histType = b.dataset.bkHist;
      $$('[data-bk-hist]').forEach((x) => x.classList.toggle('btn-gold', x === b));
      loadBankHistory(myPlayerBank.code, histType, histEl);
    });
  }
  const btnAdminHist = $('#btn-bk-admin-hist');
  if (btnAdminHist) btnAdminHist.onclick = () => loadBankHistory($('#bk-admin-bank').value, 'all', $('#bk-admin-hist'));
}
