// ----------------------------------------------------
// Hamster PWA - v3.0 Sunshine - Budget Manager
// ----------------------------------------------------
const APP_VERSION = '3.0-sunshine';

// ----------------------------------------------------
// Hamster PWA - Core App Controller & Database Setup
// ----------------------------------------------------

// ----------------------------------------------------
// XSS Escaper Helper (Security Expert recommendation)
// ----------------------------------------------------
function escapeHTML(str) {
  if (!str) return '';
  return String(str).replace(/[&<>'"`\/]/g, tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
    '`': '&#x60;',
    '/': '&#x2F;'
  }[tag] || tag));
}

// ----------------------------------------------------
// Fatal startup error UI (used when a critical CDN dependency fails to load)
// ----------------------------------------------------
function showFatalError(title, detail) {
  const render = () => {
    // Built with DOM APIs (no inline onclick) to stay within the page's strict CSP.
    document.body.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;background:#faf9f6;color:#3c3836;font-family:system-ui,sans-serif;padding:20px;text-align:center;box-sizing:border-box;';
    const icon = document.createElement('span');
    icon.style.cssText = 'font-size:64px;margin-bottom:20px;';
    icon.textContent = '🐹💤';
    const h = document.createElement('div');
    h.style.cssText = 'font-size:18px;font-weight:700;margin-bottom:8px;';
    h.textContent = title;
    const p = document.createElement('div');
    p.style.cssText = 'font-size:14px;color:#46433e;line-height:1.5;max-width:320px;margin-bottom:20px;';
    p.textContent = detail;
    const btn = document.createElement('button');
    btn.style.cssText = 'height:48px;padding:0 20px;border:none;border-radius:10px;background:#1b40d3;color:#fff;font-size:14px;font-weight:700;';
    btn.textContent = 'Retry';
    btn.addEventListener('click', () => window.location.reload());
    wrap.append(icon, h, p, btn);
    document.body.appendChild(wrap);
  };
  if (document.body) render();
  else document.addEventListener('DOMContentLoaded', render);
}

// ----------------------------------------------------
// 1. IndexedDB Setup via Dexie.js & Persistence Storage
// ----------------------------------------------------
// Guard: Dexie is loaded from a CDN. If it failed to load (offline before it was ever
// cached, or CDN outage), instantiating it would throw and blank the whole app. Fail soft.
if (typeof Dexie === 'undefined') {
  showFatalError('Couldn’t load the database engine', 'Hamster needs to fetch a small library the first time it runs. Connect to the internet once, then reopen — it works offline after that.');
  throw new Error('Dexie failed to load from CDN');
}

const db = new Dexie('HamsterDB');

// Register tab lock blocked handlers (Database upgrade durability - Lifecycle Expert recommendation)
db.on('blocked', () => {
  alert('🚨 Database update blocked by another open tab of Hamster! Please close other tabs to complete the update.');
});

db.on('versionchange', () => {
  db.close(); // Immediate release of locks
  alert('✨ Hamster was updated in another window. Reloading to apply changes!');
  window.location.reload();
});

// Version 1 schema (Removed indexes on write-heavy amount/note fields - Lifecycle Expert recommendation)
db.version(1).stores({
  transactions: '++id, [yearMonth+type], date, category, type',
  categories: '++id, name, type',
  budgets: 'category, limit'
});

// Version 2 schema (Sync Expert recommendation: String UUIDs, deleted tombstone indices)
db.version(2).stores({
  transactions: 'id, [yearMonth+type], date, category, type, deleted',
  categories: 'id, name, type, deleted',
  budgets: 'id, category, limit, deleted'
}).upgrade(async tx => {
  const transactions = await tx.table('transactions').toArray();
  for (const t of transactions) {
    if (typeof t.id === 'number') {
      const newId = generateUUID();
      await tx.table('transactions').delete(t.id);
      t.id = newId;
      t.deleted = t.deleted || 0;
      await tx.table('transactions').add(t);
    }
  }
  const categories = await tx.table('categories').toArray();
  for (const c of categories) {
    if (typeof c.id === 'number') {
      const newId = generateUUID();
      await tx.table('categories').delete(c.id);
      c.id = newId;
      c.deleted = c.deleted || 0;
      await tx.table('categories').add(c);
    }
  }
  const budgets = await tx.table('budgets').toArray();
  for (const b of budgets) {
    if (typeof b.id === 'number' || !b.id) {
      const newId = generateUUID();
      await tx.table('budgets').delete(b.category);
      b.id = newId;
      b.deleted = b.deleted || 0;
      await tx.table('budgets').add(b);
    }
  }
});

// Frozen mapping used by migrations only (kept self-contained so migration code never
// depends on app-level constants that may change over time).
const MIGRATION_SUBCAT_MAP = {
  'salary': 'income', 'freelance': 'income', 'other': 'income',
  'rent': 'needs', 'food': 'needs', 'transport': 'needs', 'bills': 'needs', 'health': 'needs', 'groceries': 'needs', 'other needs': 'needs',
  'shopping': 'wants', 'dining out': 'wants', 'entertainment': 'wants', 'travel': 'wants', 'other wants': 'wants',
  'emergency fund': 'savings', 'retirement': 'savings', 'investments': 'savings', 'other savings': 'savings'
};

// Idempotent transform of legacy categories -> subcategories and transactions type -> bucket.
// Safe to run more than once (uses bulkPut and skips transactions already carrying a bucket).
async function migrateCategoriesToSubcategories(tx) {
  let oldCategories = [];
  try {
    oldCategories = await tx.table('categories').toArray();
  } catch (e) {
    // categories table no longer exists in this version — nothing legacy to migrate.
    oldCategories = [];
  }

  const subcategories = oldCategories
    .filter(c => c && c.name)
    .map(c => ({
      id: (typeof c.id === 'string' && c.id.length > 20) ? c.id : generateUUID(),
      name: c.name,
      bucket: c.type === 'income' ? 'income' : (MIGRATION_SUBCAT_MAP[String(c.name).toLowerCase()] || 'needs'),
      deleted: c.deleted || 0,
      createdAt: c.createdAt || Date.now(),
      updatedAt: c.updatedAt || Date.now()
    }));
  if (subcategories.length > 0) {
    await tx.table('subcategories').bulkPut(subcategories); // bulkPut = idempotent on retry
  }

  const transactions = await tx.table('transactions').toArray();
  for (const t of transactions) {
    if (t.bucket) continue; // already migrated — don't clobber
    const type = t.type || 'expense';
    const category = t.category || 'Other';
    const bucket = type === 'income' ? 'income' : (MIGRATION_SUBCAT_MAP[String(category).toLowerCase()] || 'needs');
    await tx.table('transactions').update(t.id, {
      bucket: bucket,
      subcategory: category,
      deleted: t.deleted || 0,
      createdAt: t.createdAt || Date.now(),
      updatedAt: t.updatedAt || Date.now()
    });
  }
}

// Version 3 schema: dropping budgets, renaming categories -> subcategories, changing transactions type to bucket, compound index [yearMonth+bucket]
// The categories table is still readable inside THIS upgrade (the version that drops it), so the
// transform lives here to be self-contained rather than relying on a later version.
db.version(3).stores({
  transactions: 'id, [yearMonth+bucket], date, bucket, subcategory, deleted',
  subcategories: 'id, name, bucket, deleted',
  settings: 'key'
}).upgrade(async tx => {
  await migrateCategoriesToSubcategories(tx);
});

// Version 4 schema: adding borrows and recurring tables (Sunshine v3.0)
// Defensive re-run of the transform: a no-op for users already migrated at v3, and crash-proof
// (categories table may be gone) for everyone else.
db.version(4).stores({
  transactions: 'id, [yearMonth+bucket], date, bucket, subcategory, deleted',
  subcategories: 'id, name, bucket, deleted',
  settings: 'key',
  borrows: 'id, deleted',
  recurring: 'id, deleted'
}).upgrade(async tx => {
  await migrateCategoriesToSubcategories(tx);
});

// automatic uuid and sync properties hook setup (Sync Expert recommendation)
db.transactions.hook('creating', function(primKey, obj, transaction) {
  if (!obj.id) obj.id = crypto.randomUUID ? crypto.randomUUID() : generateUUID();
  obj.deleted = obj.deleted || 0;
  obj.createdAt = obj.createdAt || Date.now();
  obj.updatedAt = obj.updatedAt || Date.now();
  return obj.id;
});
db.transactions.hook('updating', function(mods, primKey, obj, transaction) {
  return { updatedAt: Date.now(), ...mods };
});

db.subcategories.hook('creating', function(primKey, obj, transaction) {
  if (!obj.id) obj.id = crypto.randomUUID ? crypto.randomUUID() : generateUUID();
  obj.deleted = obj.deleted || 0;
  obj.createdAt = obj.createdAt || Date.now();
  obj.updatedAt = obj.updatedAt || Date.now();
  return obj.id;
});
db.subcategories.hook('updating', function(mods, primKey, obj, transaction) {
  return { updatedAt: Date.now(), ...mods };
});

// uuid generator fallback for local testing in non-https/unsecured environments
function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

// Request persistent storage
async function requestStoragePersistence() {
  if (navigator.storage && navigator.storage.persist) {
    const persisted = await navigator.storage.persisted();
    if (!persisted) {
      const approved = await navigator.storage.persist();
      console.log(approved ? "persistent storage granted" : "storage is volatile");
    } else {
      console.log("storage already persisted");
    }
  }
}

// 4 fixed buckets as constants (+ borrow/recurring as special sidebar modes)
const BUCKETS = {
  INCOME: 'income',
  NEEDS: 'needs',
  WANTS: 'wants',
  SAVINGS: 'savings'
};

const VALID_BUCKETS = ['income', 'needs', 'wants', 'savings'];

// In-flight guards to prevent rapid double-taps from creating duplicate records.
const inFlight = { home: false, borrow: false, recurring: false };

// Upper bound on any single amount — well above any realistic personal figure, below the
// range where float precision on integer rupees degrades. Guards against junk/overflow input.
const MAX_AMOUNT = 10000000000; // 10 billion
function isValidAmount(n) {
  return Number.isFinite(n) && n > 0 && n <= MAX_AMOUNT;
}

// Default subcategory definitions per bucket
const DEFAULT_SUBCATEGORIES = [
  { name: 'Salary', bucket: 'income' },
  { name: 'Freelance', bucket: 'income' },
  { name: 'Other', bucket: 'income' },
  { name: 'Rent', bucket: 'needs' },
  { name: 'Food', bucket: 'needs' },
  { name: 'Transport', bucket: 'needs' },
  { name: 'Bills', bucket: 'needs' },
  { name: 'Health', bucket: 'needs' },
  { name: 'Groceries', bucket: 'needs' },
  { name: 'Other Needs', bucket: 'needs' },
  { name: 'Shopping', bucket: 'wants' },
  { name: 'Dining Out', bucket: 'wants' },
  { name: 'Entertainment', bucket: 'wants' },
  { name: 'Travel', bucket: 'wants' },
  { name: 'Other Wants', bucket: 'wants' },
  { name: 'Emergency Fund', bucket: 'savings' },
  { name: 'Retirement', bucket: 'savings' },
  { name: 'Investments', bucket: 'savings' },
  { name: 'Other Savings', bucket: 'savings' }
];

async function seedDefaultSubcategories() {
  const activeCount = (await db.subcategories.toArray()).filter(s => !s.deleted).length;
  if (activeCount === 0) {
    // Generate UUIDs on creation to satisfy schema
    const seeded = DEFAULT_SUBCATEGORIES.map(s => ({
      id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
      name: s.name,
      bucket: s.bucket,
      deleted: 0,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }));
    await db.subcategories.bulkAdd(seeded);
  }
}

// Storage Error Handler
function handleStorageError(err, context = "") {
  if (err.name === 'QuotaExceededError') {
    alert('🚨 Phone storage limit exceeded! Please clean up some space on your device.');
  } else {
    console.error(`Storage error [${context}]:`, err);
    alert(`🚨 Database operation failed: ${err.message}`);
  }
}

// Initialize database (with self-healing rollback intercepter)
async function initDB() {
  try {
    await db.open();
    await requestStoragePersistence();
    await seedDefaultSubcategories();
    await runRecurringAutoFill();
    return true;
  } catch (err) {
    if (err.name === 'VersionError') {
      console.warn("Database version mismatch detected. Attempting self-healing recovery.");
      const proceed = confirm("🚨 Database version mismatch! You are using an older version of the app. To prevent database corruption, we recommend updating the app. If you continue, ALL your transaction data and custom categories will be PERMANENTLY DELETED to reset the database. Proceed with a full database wipe?");
      if (proceed) {
        try {
          await Dexie.delete('HamsterDB');
          window.location.reload();
        } catch (delErr) {
          console.error("Failed to delete database on mismatch rollback", delErr);
          alert("Could not reset database. Please clear your browser storage manually.");
        }
        return false;
      } else {
        alert("Database load cancelled. Please refresh the page or update your app.");
        return false;
      }
    }
    handleStorageError(err, "DB Init");
    return false;
  }
}

// Helper: format numbers with commas
function formatCurrency(num) {
  const n = Number(num);
  return '₹' + (Number.isFinite(n) ? n : 0).toLocaleString('en-IN');
}

// Helper: Date parsing
function getYearMonthString(dateObj) {
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

// ----------------------------------------------------
// 2. Global State Management
// ----------------------------------------------------
const state = {
  currentTab: 'home',
  home: {
    bucket: 'needs',       // 'needs'|'wants'|'savings'|'income'|'borrow'|'recurring'
    subcategory: '',
    amountStr: '0',
    note: ''
  },
  history: {
    filter: 'this-month'
  },
  reports: {
    currentDate: new Date(),
    pieChart: null,
    barChart: null
  },
  settings: {
    bucket: 'needs'
  }
};

// ----------------------------------------------------
// 3. Tab Switching Layout Control
// ----------------------------------------------------
function switchTab(tabId) {
  // Dismiss edit drawer if open to prevent visual viewport stuck bugs
  const editDrawer = document.getElementById('edit-drawer');
  if (editDrawer && editDrawer.classList.contains('active')) {
    closeEditDrawer();
  }

  // Free Hidden active Chart.js observers when leaving Reports tab (Performance Expert recommendation)
  if (state.currentTab === 'reports' && tabId !== 'reports') {
    if (state.reports.pieChart) {
      state.reports.pieChart.destroy();
      state.reports.pieChart = null;
    }
    if (state.reports.barChart) {
      state.reports.barChart.destroy();
      state.reports.barChart = null;
    }
  }

  state.currentTab = tabId;
  
  // Update UI highlights and ARIA states (Expert 3 recommendation)
  document.querySelectorAll('.nav-item').forEach(btn => {
    if (btn.dataset.tab === tabId) {
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
    } else {
      btn.classList.remove('active');
      btn.setAttribute('aria-selected', 'false');
    }
  });

  document.querySelectorAll('.view-panel').forEach(panel => {
    if (panel.id === `panel-${tabId}`) {
      panel.classList.add('active');
    } else {
      panel.classList.remove('active');
    }
  });

  // Load specific tab datasets
  if (tabId === 'home') {
    // If coming back to home, restore the correct sidebar section
    const currentBucket = state.home.bucket;
    if (currentBucket === 'borrow') {
      loadBorrowScreen();
    } else if (currentBucket === 'recurring') {
      loadRecurringScreen();
    } else {
      renderHomeSubcategories();
    }
    updateHomeBalance();
  } else if (tabId === 'history') {
    loadHistory();
  } else if (tabId === 'reports') {
    loadReports();
  } else if (tabId === 'settings') {
    loadSettings();
  }
}

// ----------------------------------------------------
// 4. Home Screen Controller (Decimal-Free Entry & Numpad)
// ----------------------------------------------------
async function updateHomeBalance() {
  // All-time balance: every non-deleted transaction (income adds, everything else subtracts)
  // minus all outstanding (open) borrows. Kept consistent across app sessions/months.
  const transactions = await db.transactions
    .filter(t => !t.deleted)
    .toArray();

  let balance = 0;
  transactions.forEach(t => {
    if (t.bucket === 'income') balance += t.amount;
    else balance -= t.amount;
  });

  // Subtract outstanding borrows from balance
  const activeBorrows = (await db.borrows.toArray()).filter(b => !b.deleted && !b.closedAt);
  activeBorrows.forEach(b => { balance -= b.amount; });

  const balanceEl = document.getElementById('home-balance');
  balanceEl.textContent = formatCurrency(balance);
  
  if (balance >= 0) {
    balanceEl.style.color = 'var(--green)';
    balanceEl.style.background = 'var(--green-light)';
  } else {
    balanceEl.style.color = 'var(--red)';
    balanceEl.style.background = 'var(--red-light)';
  }
}

async function renderHomeSubcategories() {
  const container = document.getElementById('home-category-grid');
  container.innerHTML = '';

  const list = (await db.subcategories
    .where('bucket')
    .equals(state.home.bucket)
    .toArray()).filter(s => !s.deleted);

  // If the previously selected subcategory doesn't exist in this bucket, clear it
  if (state.home.subcategory && !list.some(s => s.name === state.home.subcategory)) {
    state.home.subcategory = '';
  }

  const fragment = document.createDocumentFragment();

  list.forEach(s => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'category-chip';
    const isSelected = s.name === state.home.subcategory;
    chip.textContent = isSelected ? `✓ ${s.name}` : s.name;

    if (isSelected) {
      chip.classList.add('active', state.home.bucket);
      chip.setAttribute('aria-pressed', 'true');
    } else {
      chip.setAttribute('aria-pressed', 'false');
    }

    chip.addEventListener('click', () => {
      state.home.subcategory = s.name;
      // Clear hint when a category is selected
      const hintEl = document.getElementById('subcat-hint');
      if (hintEl) hintEl.textContent = '';
      renderHomeSubcategories();
    });

    fragment.appendChild(chip);
  });

  // [+] chip at the end to create new subcategory inline
  const addChip = document.createElement('button');
  addChip.type = 'button';
  addChip.className = 'category-chip';
  addChip.style.borderStyle = 'dashed';
  addChip.textContent = '+ Add';
  addChip.addEventListener('click', async () => {
    const newName = prompt(`New subcategory name for ${state.home.bucket}:`);
    if (!newName) return;
    const nameTrimmed = newName.trim();
    if (!nameTrimmed) return;

    const exists = list.some(s => s.name.toLowerCase() === nameTrimmed.toLowerCase());
    if (exists) {
      alert('This subcategory already exists in this bucket!');
      return;
    }

    try {
      await db.subcategories.add({
        id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
        name: nameTrimmed,
        bucket: state.home.bucket,
        deleted: 0
      });
      state.home.subcategory = nameTrimmed;
      await renderHomeSubcategories();
    } catch (err) {
      handleStorageError(err, "Inline Add Subcategory");
    }
  });
  fragment.appendChild(addChip);
  container.appendChild(fragment);
}

// Handles numeric grid taps (zero decimals)
function handleNumpadPress(val) {
  let cur = state.home.amountStr;

  if (val === 'C') {
    cur = '0';
  } else if (val === '⌫') {
    cur = cur.slice(0, -1);
    if (cur === '') cur = '0';
  } else {
    if (cur.length < 7) {
      if (cur === '0') {
        cur = val;
      } else {
        cur += val;
      }
    }
  }

  state.home.amountStr = cur;
  document.getElementById('home-amount-display').textContent = formatCurrency(Number(cur));
}

async function saveHomeTransaction() {
  const amount = Number(state.home.amountStr);
  if (amount <= 0) {
    alert('pls enter a valid amount greater than ₹0');
    return;
  }

  if (!state.home.subcategory) {
    const hintEl = document.getElementById('subcat-hint');
    if (hintEl) hintEl.textContent = 'Add category to save';
    return;
  }

  if (inFlight.home) return;
  inFlight.home = true;
  const addBtn = document.getElementById('btn-home-add');
  if (addBtn) addBtn.disabled = true;

  const today = new Date();
  const yearMonth = getYearMonthString(today);
  const noteValue = document.getElementById('home-note-input').value.trim();

  // Fix localized date timezone calculation: Strictly local splits
  const localDateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const tx = {
    id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
    bucket: state.home.bucket,
    subcategory: state.home.subcategory,
    amount: amount,
    note: noteValue || state.home.subcategory,
    date: localDateStr,
    yearMonth: yearMonth,
    deleted: 0
  };

  try {
    await db.transactions.add(tx);
    
    // Immediate UI reset
    state.home.amountStr = '0';
    document.getElementById('home-amount-display').textContent = '₹0';
    document.getElementById('home-note-input').value = '';
    document.getElementById('home-note-input').blur(); 
    
    await updateHomeBalance();
    await renderHomeSubcategories();
  } catch (err) {
    handleStorageError(err, "Save Home Tx");
  } finally {
    inFlight.home = false;
    if (addBtn) addBtn.disabled = false;
  }
}

// ----------------------------------------------------
// 5. Home Sidebar Switcher (entry / borrow / recurring)
// ----------------------------------------------------
function switchHomeSidebar(bucket) {
  state.home.bucket = bucket;
  const allBuckets = ['needs', 'wants', 'savings', 'income', 'borrow', 'recurring'];
  allBuckets.forEach(x => {
    const btn = document.getElementById(`bucket-btn-${x}`);
    if (btn) {
      btn.classList.remove('active');
      btn.setAttribute('aria-selected', 'false');
    }
  });
  const activeBtn = document.getElementById(`bucket-btn-${bucket}`);
  if (activeBtn) {
    activeBtn.classList.add('active', bucket);
    activeBtn.setAttribute('aria-selected', 'true');
  }

  const entrySection = document.getElementById('home-entry-section');
  const borrowSection = document.getElementById('home-borrow-section');
  const recurringSection = document.getElementById('home-recurring-section');

  if (bucket === 'borrow') {
    entrySection.style.display = 'none';
    borrowSection.style.display = 'flex';
    recurringSection.style.display = 'none';
    loadBorrowScreen();
  } else if (bucket === 'recurring') {
    entrySection.style.display = 'none';
    borrowSection.style.display = 'none';
    recurringSection.style.display = 'flex';
    loadRecurringScreen();
  } else {
    entrySection.style.display = 'flex';
    borrowSection.style.display = 'none';
    recurringSection.style.display = 'none';
    // Reset subcategory when switching buckets
    state.home.subcategory = '';
    renderHomeSubcategories();
  }
}

// ----------------------------------------------------
// 6. Logs History View (Filters, Groupings, Collapsible Buckets)
// ----------------------------------------------------
const BUCKET_METADATA = {
  needs: { name: 'Needs', icon: '🏠', color: 'var(--color-needs)' },
  wants: { name: 'Wants', icon: '🎮', color: 'var(--color-wants)' },
  savings: { name: 'Savings', icon: '🏦', color: 'var(--color-savings)' },
  income: { name: 'Income', icon: '💼', color: 'var(--color-income)' },
  borrow: { name: 'Borrows', icon: '🤝', color: 'var(--color-borrow)' }
};

async function loadHistory() {
  const container = document.getElementById('history-list-container');
  container.innerHTML = '';

  // One-time delegated handlers — a single listener serves all transaction rows,
  // so re-rendering the list doesn't pile up per-item listeners.
  if (!container.dataset.delegated) {
    container.dataset.delegated = '1';
    const selectFromEvent = (e) => {
      const itemEl = e.target.closest('.tx-item');
      if (!itemEl || !container.contains(itemEl)) return;
      const item = state.history.itemMap && state.history.itemMap[itemEl.dataset.txId];
      if (!item) return;
      state.history.lastActiveElement = itemEl;
      openEditDrawer(item);
    };
    container.addEventListener('click', selectFromEvent);
    container.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (!e.target.closest('.tx-item')) return;
        e.preventDefault();
        selectFromEvent(e);
      }
    });
  }
  state.history.itemMap = {};

  const today = new Date();
  let queryStartStr = '';
  
  if (state.history.filter === 'this-month') {
    queryStartStr = getYearMonthString(today);
  } else if (state.history.filter === 'last-month') {
    const lastMonthDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    queryStartStr = getYearMonthString(lastMonthDate);
  }

  let txList = [];
  if (state.history.filter === 'all-time') {
    txList = await db.transactions.orderBy('date').reverse().filter(t => !t.deleted).toArray();
  } else {
    txList = await db.transactions
      .where('date')
      .startsWith(queryStartStr)
      .reverse()
      .filter(t => !t.deleted)
      .toArray();
  }

  if (txList.length === 0) {
    container.innerHTML = `<div style="text-align: center; color: var(--color-subtext); padding: 40px 0; font-size: 14px;">No transactions logged in this period.</div>`;
    return;
  }

  // Group transactions: bucket -> subcategory -> list of items
  const bucketGroups = {
    needs: {},
    wants: {},
    savings: {},
    income: {}
  };

  const bucketTotals = {
    needs: 0,
    wants: 0,
    savings: 0,
    income: 0
  };

  txList.forEach(t => {
    const b = t.bucket || 'needs';
    if (!bucketGroups[b]) bucketGroups[b] = {};
    
    const subcat = t.subcategory || 'Uncategorized';
    if (!bucketGroups[b][subcat]) {
      bucketGroups[b][subcat] = {
        name: subcat,
        total: 0,
        items: []
      };
    }

    bucketGroups[b][subcat].total += t.amount;
    bucketGroups[b][subcat].items.push(t);
    bucketTotals[b] += t.amount;
  });

  const fragment = document.createDocumentFragment();

  // Render collapsible sections for each bucket in BUCKET_METADATA order (skip borrow — rendered separately)
  Object.keys(BUCKET_METADATA).forEach(bKey => {
    if (bKey === 'borrow') return;
    const meta = BUCKET_METADATA[bKey];
    const subcats = bucketGroups[bKey];
    const total = bucketTotals[bKey];

    // Only render the bucket section if it has transactions
    if (!subcats || total === 0) return;

    const sectionDiv = document.createElement('div');
    sectionDiv.className = 'bucket-history-section collapsed';

    const headerDiv = document.createElement('div');
    headerDiv.className = 'bucket-history-header';
    headerDiv.setAttribute('role', 'button');
    headerDiv.setAttribute('tabindex', '0');
    headerDiv.setAttribute('aria-expanded', 'false');
    headerDiv.innerHTML = `
      <div class="bucket-history-title" style="color: ${meta.color}">
        <span>${meta.icon}</span>
        <span>${meta.name}</span>
      </div>
      <div class="bucket-history-right">
        <span class="bucket-history-total" style="color: ${meta.color}">${formatCurrency(total)}</span>
        <svg class="chevron-icon" viewBox="0 0 24 24"><path d="m19 9-7 7-7-7"/></svg>
      </div>
    `;

    headerDiv.addEventListener('click', () => {
      const collapsed = sectionDiv.classList.toggle('collapsed');
      headerDiv.setAttribute('aria-expanded', !collapsed);
    });
    headerDiv.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const collapsed = sectionDiv.classList.toggle('collapsed');
        headerDiv.setAttribute('aria-expanded', !collapsed);
      }
    });

    const contentDiv = document.createElement('div');
    contentDiv.className = 'bucket-history-content';

    // Sort subcategories by total spending desc
    const sortedSubcats = Object.values(subcats).sort((x, y) => y.total - x.total);

    sortedSubcats.forEach(group => {
      const subcatGroup = document.createElement('div');
      subcatGroup.className = 'subcategory-group';

      const subcatHeader = document.createElement('div');
      subcatHeader.className = 'subcategory-header';
      subcatHeader.innerHTML = `
        <span>${escapeHTML(group.name)}</span>
        <span class="subcategory-sum">${formatCurrency(group.total)}</span>
      `;
      subcatGroup.appendChild(subcatHeader);

      group.items.forEach(item => {
        const itemEl = document.createElement('div');
        itemEl.className = 'tx-item';
        itemEl.setAttribute('role', 'button');
        itemEl.setAttribute('tabindex', '0');

        const [y, m, d] = item.date.split('-').map(Number);
        const formattedDate = new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
        const sign = item.bucket === 'income' ? '+' : '-';
        const txColorClass = item.bucket === 'income' ? 'income' : 'expense';

        itemEl.setAttribute('aria-label', `Edit transaction: ${item.note}, amount ${sign}${formatCurrency(item.amount)}, date ${formattedDate}`);

        itemEl.dataset.txId = item.id;
        state.history.itemMap[item.id] = item;

        itemEl.innerHTML = `
          <div class="tx-details">
            <span class="tx-note">${escapeHTML(item.note)}</span>
            <span class="tx-date">${formattedDate}</span>
          </div>
          <span class="tx-amount ${txColorClass}">${sign}${formatCurrency(item.amount)}</span>
        `;

        subcatGroup.appendChild(itemEl);
      });

      contentDiv.appendChild(subcatGroup);
    });

    sectionDiv.appendChild(headerDiv);
    sectionDiv.appendChild(contentDiv);
    fragment.appendChild(sectionDiv);
  });

  container.appendChild(fragment);

  // Append active borrows section for the viewed period
  await renderBorrowHistorySection(container, queryStartStr);
}

async function renderBorrowHistorySection(container, queryStartStr) {
  const allBorrows = (await db.borrows.toArray()).filter(b => !b.deleted);
  if (allBorrows.length === 0) return;

  // For "all-time" queryStartStr is '', show all borrows once
  // For a specific month, show borrows active in that month
  const activeBorrows = allBorrows.filter(b => {
    const borrowYM = b.dateBorrowed.substring(0, 7);
    if (queryStartStr && borrowYM > queryStartStr) return false; // borrow created after this period
    if (b.closedAt) {
      const closedYM = getYearMonthString(new Date(b.closedAt));
      if (queryStartStr && closedYM < queryStartStr) return false; // closed before this period
    }
    return true;
  });

  if (activeBorrows.length === 0) return;

  const meta = BUCKET_METADATA.borrow;
  const totalBorrow = activeBorrows.reduce((sum, b) => sum + b.amount, 0);

  const sectionDiv = document.createElement('div');
  sectionDiv.className = 'bucket-history-section collapsed';

  const headerDiv = document.createElement('div');
  headerDiv.className = 'bucket-history-header';
  headerDiv.setAttribute('role', 'button');
  headerDiv.setAttribute('tabindex', '0');
  headerDiv.setAttribute('aria-expanded', 'false');
  headerDiv.innerHTML = `
    <div class="bucket-history-title" style="color: ${meta.color}">
      <span>${meta.icon}</span>
      <span>${meta.name}</span>
    </div>
    <div class="bucket-history-right">
      <span class="bucket-history-total" style="color: ${meta.color}">${formatCurrency(totalBorrow)}</span>
      <svg class="chevron-icon" viewBox="0 0 24 24"><path d="m19 9-7 7-7-7"/></svg>
    </div>
  `;
  headerDiv.addEventListener('click', () => {
    const collapsed = sectionDiv.classList.toggle('collapsed');
    headerDiv.setAttribute('aria-expanded', !collapsed);
  });

  const contentDiv = document.createElement('div');
  contentDiv.className = 'bucket-history-content';

  activeBorrows.forEach(b => {
    const [y, mo, d] = b.dateBorrowed.split('-').map(Number);
    const dateStr = new Date(y, mo - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    const statusLabel = b.closedAt ? ' · repaid' : ' · outstanding';
    const itemEl = document.createElement('div');
    itemEl.className = 'tx-item';
    itemEl.innerHTML = `
      <div class="tx-details">
        <span class="tx-note">${b.note ? escapeHTML(b.note) : 'Borrow'}${statusLabel}</span>
        <span class="tx-date">${dateStr}</span>
      </div>
      <span class="tx-amount expense">${formatCurrency(b.amount)}</span>
    `;
    contentDiv.appendChild(itemEl);
  });

  sectionDiv.appendChild(headerDiv);
  sectionDiv.appendChild(contentDiv);
  container.appendChild(sectionDiv);
}

// Edit/Delete sliding drawer manager
async function openEditDrawer(item) {
  document.getElementById('edit-tx-id').value = item.id;
  document.getElementById('edit-tx-amount').value = item.amount;
  document.getElementById('edit-tx-note').value = item.note;
  document.getElementById('edit-tx-date').value = item.date;

  const today = new Date();
  const localDateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  document.getElementById('edit-tx-date').max = localDateStr;

  // Populate bucket select
  const bucketSelect = document.getElementById('edit-tx-bucket');
  bucketSelect.value = item.bucket || 'needs';

  // Populate subcategory select for the current bucket
  await populateEditSubcategorySelect(item.bucket || 'needs', item.subcategory);

  // Reactive: when bucket changes, reload subcategory options
  bucketSelect.onchange = async () => {
    await populateEditSubcategorySelect(bucketSelect.value, null);
  };

  document.getElementById('edit-drawer-overlay').classList.add('active');
  document.getElementById('edit-drawer').classList.add('active');
  document.body.style.overflow = 'hidden';

  setTimeout(() => {
    const amountInput = document.getElementById('edit-tx-amount');
    if (amountInput) amountInput.focus();
  }, 50);
}

async function populateEditSubcategorySelect(bucket, selectedSubcat) {
  const subcatSelect = document.getElementById('edit-tx-subcategory');
  subcatSelect.innerHTML = '';
  const list = (await db.subcategories.where('bucket').equals(bucket).toArray()).filter(s => !s.deleted);
  list.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s.name;
    opt.textContent = s.name;
    if (s.name === selectedSubcat) opt.selected = true;
    subcatSelect.appendChild(opt);
  });
  // Preserve the transaction's existing subcategory even if it belongs to another
  // bucket (or was deleted), so editing doesn't silently drop it.
  if (selectedSubcat && !list.some(s => s.name === selectedSubcat)) {
    const opt = document.createElement('option');
    opt.value = selectedSubcat;
    opt.textContent = selectedSubcat;
    opt.selected = true;
    subcatSelect.insertBefore(opt, subcatSelect.firstChild);
  }
  if (subcatSelect.options.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '— none —';
    subcatSelect.appendChild(opt);
  }
}

function closeEditDrawer() {
  document.getElementById('edit-drawer-overlay').classList.remove('active');
  const editDrawer = document.getElementById('edit-drawer');
  editDrawer.classList.remove('active');
  editDrawer.style.transform = ''; // clears viewport inline style to prevent Drawer stuck bug!
  editDrawer.style.maxHeight = ''; // clear dynamic max height style
  document.body.style.overflow = ''; // Unlocks background scroll
  if (state.history && state.history.lastActiveElement) {
    state.history.lastActiveElement.focus();
    state.history.lastActiveElement = null;
  } else if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur(); // dismisses dynamic keyboard focus safely
  }
}

async function saveEditedTransaction() {
  const id = document.getElementById('edit-tx-id').value;
  const amount = Math.round(Number(document.getElementById('edit-tx-amount').value));
  const note = document.getElementById('edit-tx-note').value.trim();
  const date = document.getElementById('edit-tx-date').value;
  const bucket = document.getElementById('edit-tx-bucket').value;
  const subcategory = document.getElementById('edit-tx-subcategory').value;

  if (!isValidAmount(amount)) {
    alert('pls enter a valid amount');
    return;
  }
  if (!VALID_BUCKETS.includes(bucket)) {
    alert('pls select a valid bucket');
    return;
  }

  if (!date) {
    alert('pls pick a date');
    return;
  }

  const today = new Date();
  const localDateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  if (date > localDateStr) {
    alert('cannot record transaction in the future');
    return;
  }

  const original = await db.transactions.get(id);
  if (!original) return;

  const [y, m, d] = date.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const yearMonth = getYearMonthString(dateObj);

  try {
    await db.transactions.update(id, {
      amount: amount,
      bucket: bucket,
      subcategory: subcategory || original.subcategory,
      note: note || subcategory || original.subcategory,
      date: date,
      yearMonth: yearMonth
    });
    closeEditDrawer();
    loadHistory();
  } catch (err) {
    handleStorageError(err, "Save Edited Tx");
  }
}

async function deleteTransaction() {
  const id = document.getElementById('edit-tx-id').value;
  if (confirm('Are you sure you want to delete this transaction?')) {
    try {
      // Soft Delete transaction (Sync Architect recommendation)
      await db.transactions.update(id, { deleted: 1 });
      closeEditDrawer();
      loadHistory();
    } catch (err) {
      handleStorageError(err, "Delete Tx");
    }
  }
}

// ----------------------------------------------------
// Borrow Tracker
// ----------------------------------------------------
async function loadBorrowScreen() {
  const listEl = document.getElementById('borrow-list');
  listEl.innerHTML = '';

  const all = (await db.borrows.toArray()).filter(b => !b.deleted);
  const today = new Date();
  const currentYM = getYearMonthString(today);

  // Active = not yet closed, or closed this month
  const active = all.filter(b => {
    if (!b.closedAt) return true;
    const closedYM = getYearMonthString(new Date(b.closedAt));
    return closedYM >= currentYM;
  });

  if (active.length === 0) {
    listEl.innerHTML = `<div style="text-align:center;color:var(--color-subtext);font-size:13px;padding:24px 0;">No active borrows. Tap + Add to track one.</div>`;
    return;
  }

  const fragment = document.createDocumentFragment();
  active.forEach(b => {
    const [y, mo, d] = b.dateBorrowed.split('-').map(Number);
    const dateStr = new Date(y, mo - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

    const item = document.createElement('div');
    item.className = 'borrow-item';
    item.innerHTML = `
      <div class="borrow-item-row">
        <span class="borrow-amount">${formatCurrency(b.amount)}</span>
        <button class="btn-close-item" data-id="${b.id}" aria-label="Mark borrow as repaid">CLOSE</button>
      </div>
      <div class="borrow-item-row">
        <span style="font-size:12px;color:var(--color-subtext);">${dateStr}</span>
        ${b.note ? `<span style="font-size:12px;color:var(--color-subtext);max-width:60%;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHTML(b.note)}</span>` : ''}
      </div>
    `;
    item.querySelector('.btn-close-item').addEventListener('click', async (e) => {
      if (confirm('Mark this borrow as repaid? It will no longer appear in active borrows.')) {
        await db.borrows.update(e.currentTarget.dataset.id, { closedAt: Date.now() });
        await loadBorrowScreen();
        await updateHomeBalance();
      }
    });
    fragment.appendChild(item);
  });
  listEl.appendChild(fragment);
}

// Tracks the element to restore focus to after a drawer closes (keyed by drawer name).
const drawerReturnFocus = {};

// Shared Tab focus trap — keeps keyboard focus cycling inside the active drawer.
function trapDrawerFocus(e) {
  if (e.key !== 'Tab') return;
  const drawer = e.currentTarget;
  const focusables = drawer.querySelectorAll('button, input:not([type="hidden"]), select, textarea, [tabindex="0"]');
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey) {
    if (document.activeElement === first) {
      last.focus();
      e.preventDefault();
    }
  } else {
    if (document.activeElement === last) {
      first.focus();
      e.preventDefault();
    }
  }
}

function openBorrowDrawer() {
  drawerReturnFocus.borrow = document.activeElement;
  const today = new Date();
  const localDateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  document.getElementById('borrow-amount').value = '';
  document.getElementById('borrow-date').value = localDateStr;
  document.getElementById('borrow-note').value = '';
  document.getElementById('borrow-drawer-overlay').classList.add('active');
  document.getElementById('borrow-drawer').classList.add('active');
  document.body.style.overflow = 'hidden';
  setTimeout(() => document.getElementById('borrow-amount').focus(), 50);
}

function closeBorrowDrawer() {
  document.getElementById('borrow-drawer-overlay').classList.remove('active');
  document.getElementById('borrow-drawer').classList.remove('active');
  document.body.style.overflow = '';
  if (drawerReturnFocus.borrow && typeof drawerReturnFocus.borrow.focus === 'function') {
    drawerReturnFocus.borrow.focus();
    drawerReturnFocus.borrow = null;
  }
}

async function saveBorrow() {
  const amount = Math.round(Number(document.getElementById('borrow-amount').value));
  const date = document.getElementById('borrow-date').value;
  const note = document.getElementById('borrow-note').value.trim();

  if (!isValidAmount(amount)) { alert('pls enter a valid amount'); return; }
  if (!date) { alert('pls pick a date'); return; }

  if (inFlight.borrow) return;
  inFlight.borrow = true;
  const saveBtn = document.getElementById('btn-borrow-drawer-save');
  if (saveBtn) saveBtn.disabled = true;

  try {
    await db.borrows.add({
      id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
      amount: amount,
      dateBorrowed: date,
      note: note,
      closedAt: null,
      deleted: 0,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
    closeBorrowDrawer();
    await loadBorrowScreen();
    await updateHomeBalance();
  } catch (err) {
    handleStorageError(err, 'Save Borrow');
  } finally {
    inFlight.borrow = false;
    if (saveBtn) saveBtn.disabled = false;
  }
}

// ----------------------------------------------------
// Recurring Expenses
// ----------------------------------------------------
async function loadRecurringScreen() {
  const listEl = document.getElementById('recurring-list');
  listEl.innerHTML = '';

  const all = (await db.recurring.toArray()).filter(r => !r.deleted && !r.closedAt);

  if (all.length === 0) {
    listEl.innerHTML = `<div style="text-align:center;color:var(--color-subtext);font-size:13px;padding:24px 0;">No recurring expenses. Tap + Add to set one up.</div>`;
    return;
  }

  const fragment = document.createDocumentFragment();
  all.forEach(r => {
    const endLabel = `Until ${r.endYear}-${String(r.endMonth).padStart(2, '0')}`;
    const bucketMeta = BUCKET_METADATA[r.bucket] || { color: 'var(--color-text)' };

    const item = document.createElement('div');
    item.className = 'recurring-item';
    item.innerHTML = `
      <div class="recurring-item-row">
        <span style="font-size:14px;font-weight:700;">${escapeHTML(r.name)}</span>
        <span class="recurring-amount">${formatCurrency(r.amount)}</span>
      </div>
      <div class="recurring-item-row">
        <span style="font-size:12px;color:${bucketMeta.color};font-weight:600;">${escapeHTML(r.bucket)} · ${escapeHTML(r.subcategory)}</span>
        <span style="font-size:11px;color:var(--color-subtext);">${endLabel}</span>
      </div>
      <div class="recurring-item-row" style="margin-top:4px;">
        <button class="btn-close-item btn-recurring-edit" data-id="${r.id}" style="color:var(--accent);border-color:var(--accent);">EDIT</button>
        <button class="btn-close-item btn-recurring-close" data-id="${r.id}">CLOSE</button>
      </div>
    `;
    item.querySelector('.btn-recurring-edit').addEventListener('click', (e) => {
      openRecurringDrawer(r);
    });
    item.querySelector('.btn-recurring-close').addEventListener('click', async (e) => {
      if (confirm(`Stop "${r.name}" from next month? This month's already filled entry stays.`)) {
        await db.recurring.update(e.currentTarget.dataset.id, { closedAt: Date.now() });
        await loadRecurringScreen();
      }
    });
    fragment.appendChild(item);
  });
  listEl.appendChild(fragment);
}

async function openRecurringDrawer(existing = null) {
  drawerReturnFocus.recurring = document.activeElement;
  document.getElementById('recurring-edit-id').value = existing ? existing.id : '';
  document.getElementById('recurring-drawer-title').textContent = existing ? 'Edit Recurring' : 'Add Recurring';
  document.getElementById('recurring-name').value = existing ? existing.name : '';
  document.getElementById('recurring-amount').value = existing ? existing.amount : '';

  const bucket = existing ? existing.bucket : 'needs';
  document.getElementById('recurring-bucket').value = bucket;
  await populateRecurringSubcategorySelect(bucket, existing ? existing.subcategory : null);

  document.getElementById('recurring-bucket').onchange = async function() {
    await populateRecurringSubcategorySelect(this.value, null);
  };

  if (existing) {
    const endStr = `${existing.endYear}-${String(existing.endMonth).padStart(2, '0')}`;
    document.getElementById('recurring-end-month').value = endStr;
  } else {
    document.getElementById('recurring-end-month').value = '';
  }

  document.getElementById('recurring-drawer-overlay').classList.add('active');
  document.getElementById('recurring-drawer').classList.add('active');
  document.body.style.overflow = 'hidden';
  setTimeout(() => document.getElementById('recurring-name').focus(), 50);
}

async function populateRecurringSubcategorySelect(bucket, selected) {
  const sel = document.getElementById('recurring-subcategory');
  sel.innerHTML = '';
  const list = (await db.subcategories.where('bucket').equals(bucket).toArray()).filter(s => !s.deleted);
  list.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s.name;
    opt.textContent = s.name;
    if (s.name === selected) opt.selected = true;
    sel.appendChild(opt);
  });
  if (list.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '— none —';
    sel.appendChild(opt);
  }
}

function closeRecurringDrawer() {
  document.getElementById('recurring-drawer-overlay').classList.remove('active');
  document.getElementById('recurring-drawer').classList.remove('active');
  document.body.style.overflow = '';
  if (drawerReturnFocus.recurring && typeof drawerReturnFocus.recurring.focus === 'function') {
    drawerReturnFocus.recurring.focus();
    drawerReturnFocus.recurring = null;
  }
}

async function saveRecurring() {
  const editId = document.getElementById('recurring-edit-id').value;
  const name = document.getElementById('recurring-name').value.trim();
  const amount = Math.round(Number(document.getElementById('recurring-amount').value));
  const bucket = document.getElementById('recurring-bucket').value;
  const subcategory = document.getElementById('recurring-subcategory').value;
  const endMonthVal = document.getElementById('recurring-end-month').value;

  if (!name) { alert('pls enter a name'); return; }
  if (!isValidAmount(amount)) { alert('pls enter a valid amount'); return; }
  if (!subcategory) { alert('pls select a subcategory'); return; }
  if (!endMonthVal) { alert('pls pick an end month'); return; }

  const [endYear, endMonth] = endMonthVal.split('-').map(Number);
  const today = new Date();
  const currentYM = getYearMonthString(today);

  if (inFlight.recurring) return;
  inFlight.recurring = true;
  const recSaveBtn = document.getElementById('btn-recurring-drawer-save');
  if (recSaveBtn) recSaveBtn.disabled = true;
  try {

  if (editId) {
    // Editing existing
    const original = await db.recurring.get(editId);
    if (!original) return;

    const amountChanged = original.amount !== amount;
    let applyRetroactive = false;
    if (amountChanged) {
      applyRetroactive = confirm('Amount changed. Apply to past already-filled entries too?\n\nOK = update past entries\nCancel = future months only');
    }

    await db.recurring.update(editId, { name, amount, bucket, subcategory, endYear, endMonth });

    if (amountChanged && applyRetroactive) {
      // Retroactively update all transactions from this recurring
      const txs = (await db.transactions.toArray()).filter(t => t.recurringId === editId && !t.deleted);
      for (const tx of txs) {
        await db.transactions.update(tx.id, { amount, bucket, subcategory });
      }
    }
  } else {
    // Adding new — starts this month and runs through its end month.
    const newId = crypto.randomUUID ? crypto.randomUUID() : generateUUID();
    const endYM = `${endYear}-${String(endMonth).padStart(2, '0')}`;
    const isActiveThisMonth = endYM >= currentYM; // recurring is still within its run window
    await db.recurring.add({
      id: newId,
      name, amount, bucket, subcategory,
      endYear, endMonth,
      startYM: currentYM,
      lastFilledYM: isActiveThisMonth ? currentYM : null,
      closedAt: null,
      deleted: 0,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });

    // Fill the current month immediately if the recurring is active now.
    if (isActiveThisMonth) {
      const [thisYear, thisMonthNum] = currentYM.split('-').map(Number);
      await fillRecurringForMonth(newId, { name, amount, bucket, subcategory, endYear, endMonth }, thisYear, thisMonthNum);
    }
  }

  closeRecurringDrawer();
  await loadRecurringScreen();
  } finally {
    inFlight.recurring = false;
    if (recSaveBtn) recSaveBtn.disabled = false;
  }
}

async function fillRecurringForMonth(recId, rec, year, month) {
  const ymStr = `${year}-${String(month).padStart(2, '0')}`;
  // Skip if already filled for this month
  const existing = (await db.transactions.where('yearMonth').equals(ymStr).toArray())
    .find(t => t.recurringId === recId && !t.deleted);
  if (existing) return;

  const dateStr = `${year}-${String(month).padStart(2, '0')}-01`;
  await db.transactions.add({
    id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
    bucket: rec.bucket,
    subcategory: rec.subcategory,
    amount: rec.amount,
    note: rec.name,
    date: dateStr,
    yearMonth: ymStr,
    recurringId: recId,
    deleted: 0,
    createdAt: Date.now(),
    updatedAt: Date.now()
  });
}

// Returns the next "YYYY-MM" after the given one (rolls across year boundary).
function nextYearMonth(ym) {
  let [y, m] = ym.split('-').map(Number);
  m += 1;
  if (m > 12) { m = 1; y += 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

// Backfills every active recurring expense for each month from where it left off up to the
// current month (capped at its end month), so months when the app wasn't opened aren't skipped.
// Per-recurring `lastFilledYM` bounds the work; fillRecurringForMonth is idempotent as a backstop.
async function runRecurringAutoFill() {
  const currentYM = getYearMonthString(new Date());
  const active = (await db.recurring.toArray()).filter(r => !r.deleted && !r.closedAt);

  for (const r of active) {
    const endYM = `${r.endYear}-${String(r.endMonth).padStart(2, '0')}`;

    // Where this recurring begins: its stored start, else the month it was created.
    const startYM = r.startYM || getYearMonthString(new Date(r.createdAt || Date.now()));
    // Resume from the month after the last fill, else from the start month.
    let fromYM = r.lastFilledYM ? nextYearMonth(r.lastFilledYM) : startYM;
    const throughYM = currentYM < endYM ? currentYM : endYM; // min(currentYM, endYM)

    let filledTo = r.lastFilledYM || null;
    for (let ym = fromYM; ym <= throughYM; ym = nextYearMonth(ym)) {
      const [y, m] = ym.split('-').map(Number);
      await fillRecurringForMonth(r.id, r, y, m);
      filledTo = ym;
    }
    if (filledTo && filledTo !== r.lastFilledYM) {
      await db.recurring.update(r.id, { lastFilledYM: filledTo });
    }

    // Past its end month — auto-close once fully filled.
    if (endYM < currentYM) {
      await db.recurring.update(r.id, { closedAt: Date.now() });
    }
  }
}

// Helper to retrieve key-value settings
async function getSetting(key, defaultValue = null) {
  const item = await db.settings.get(key);
  return item ? item.value : defaultValue;
}

// Helper to save key-value settings
async function saveSetting(key, value) {
  await db.settings.put({ key: key, value: value });
}

async function renderBudgetHealth(transactions, ymStr) {
  const container = document.getElementById('reports-budget-health-container');
  if (!container) return;

  const monthlyIncome = await getSetting('monthlyIncome', 0);
  if (!monthlyIncome || monthlyIncome <= 0) {
    container.innerHTML = `
      <div class="card" style="display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; padding: 20px;">
        <span style="font-size: 24px;">💡</span>
        <div style="font-weight: 700; font-size: 14px;">Set Monthly Budget</div>
        <div style="font-size: 12px; color: var(--color-subtext); line-height: 1.4;">
          Enter your monthly budget above to unlock 50/30/20 targets!
        </div>
      </div>
    `;
    return;
  }

  // Calculate actuals per bucket
  const actuals = { needs: 0, wants: 0, savings: 0 };
  transactions.forEach(t => {
    if (t.bucket && actuals[t.bucket] !== undefined) {
      actuals[t.bucket] += t.amount;
    }
  });

  // 50/30/20 targets
  const targets = {
    needs: Math.round(monthlyIncome * 0.50),
    wants: Math.round(monthlyIncome * 0.20),
    savings: Math.round(monthlyIncome * 0.30)
  };

  const pct = {
    needs: targets.needs > 0 ? (actuals.needs / targets.needs) * 100 : 0,
    wants: targets.wants > 0 ? (actuals.wants / targets.wants) * 100 : 0,
    savings: targets.savings > 0 ? (actuals.savings / targets.savings) * 100 : 0
  };

  // Color logic
  const getSpendColor = (percent) => {
    if (percent > 90) return 'var(--red)';
    if (percent > 70) return 'var(--amber)';
    return 'var(--green)';
  };

  const getSaveColor = (percent) => {
    if (percent >= 100) return 'var(--green)';
    if (percent >= 60) return 'var(--amber)';
    return 'var(--red)';
  };

  const colors = {
    needs: getSpendColor(pct.needs),
    wants: getSpendColor(pct.wants),
    savings: getSaveColor(pct.savings)
  };

  container.innerHTML = `
    <div class="card" style="display: flex; flex-direction: column; gap: 14px;">
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <span style="font-size: 13px; font-weight: 700; text-transform: uppercase; color: var(--color-subtext); letter-spacing: 0.5px;">Budget Health</span>
        <span style="font-family: var(--font-mono); font-size: 11px; color: var(--color-subtext);">Monthly Budget: ${formatCurrency(monthlyIncome)}</span>
      </div>

      <div class="health-row">
        <div class="health-info">
          <div class="health-label">🏠 <span>Needs (50%)</span></div>
          <div class="health-values">
            <span>${formatCurrency(actuals.needs)}</span> / 
            <span style="color: var(--color-subtext);">${formatCurrency(targets.needs)}</span>
            <span class="health-pct" style="color: ${colors.needs}; margin-left: 6px;">${pct.needs.toFixed(0)}%</span>
          </div>
        </div>
        <div class="health-progress-container">
          <div class="health-progress-bar" style="width: ${Math.min(pct.needs, 100)}%; background-color: ${colors.needs};"></div>
        </div>
      </div>

      <div class="health-row">
        <div class="health-info">
          <div class="health-label">🎮 <span>Wants (20%)</span></div>
          <div class="health-values">
            <span>${formatCurrency(actuals.wants)}</span> / 
            <span style="color: var(--color-subtext);">${formatCurrency(targets.wants)}</span>
            <span class="health-pct" style="color: ${colors.wants}; margin-left: 6px;">${pct.wants.toFixed(0)}%</span>
          </div>
        </div>
        <div class="health-progress-container">
          <div class="health-progress-bar" style="width: ${Math.min(pct.wants, 100)}%; background-color: ${colors.wants};"></div>
        </div>
      </div>

      <div class="health-row">
        <div class="health-info">
          <div class="health-label">🏦 <span>Savings (30%)</span></div>
          <div class="health-values">
            <span>${formatCurrency(actuals.savings)}</span> / 
            <span style="color: var(--color-subtext);">${formatCurrency(targets.savings)}</span>
            <span class="health-pct" style="color: ${colors.savings}; margin-left: 6px;">${pct.savings.toFixed(0)}%</span>
          </div>
        </div>
        <div class="health-progress-container">
          <div class="health-progress-bar" style="width: ${Math.min(pct.savings, 100)}%; background-color: ${colors.savings};"></div>
        </div>
      </div>
    </div>
  `;
}

// ----------------------------------------------------
// 6. Reports View & Chart.js Integration
// ----------------------------------------------------
function getMonthName(date) {
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

async function loadReports() {
  const rDate = state.reports.currentDate;
  const ymStr = getYearMonthString(rDate);

  document.getElementById('reports-month-label').textContent = getMonthName(rDate);

  // Populate budget input from saved setting
  const savedIncome = await getSetting('monthlyIncome', 0);
  const incomeInput = document.getElementById('settings-income-input');
  if (incomeInput && !incomeInput.matches(':focus')) {
    incomeInput.value = savedIncome > 0 ? savedIncome : '';
  }
  updateIncomeTargetsPreview(savedIncome);

  // Safe Check: Dynamically append/remove error tags leaving canvas tags intact
  if (typeof Chart === 'undefined') {
    ['reports-pie-chart', 'reports-bar-chart'].forEach(id => {
      const canvas = document.getElementById(id);
      if (canvas) {
        canvas.style.display = 'none';
        let err = document.getElementById(id + '-offline');
        if (!err) {
          err = document.createElement('div');
          err.id = id + '-offline';
          err.style = 'text-align:center;padding:40px;color:var(--color-subtext);font-size:13px;font-family:var(--font-mono)';
          err.textContent = 'Chart module loading or offline...';
          canvas.parentNode.appendChild(err);
        }
      }
    });
    return;
  } else {
    ['reports-pie-chart', 'reports-bar-chart'].forEach(id => {
      const canvas = document.getElementById(id);
      if (canvas) {
        canvas.style.display = 'block';
        const err = document.getElementById(id + '-offline');
        if (err) err.remove();
      }
    });
  }

  // Load active transactions of selected month
  const transactions = await db.transactions
    .where('date')
    .startsWith(ymStr)
    .filter(t => !t.deleted)
    .toArray();

  // Guard against tab switch race while waiting for transactions
  if (state.currentTab !== 'reports') return;

  let totalIncome = 0;
  let totalExpense = 0;
  
  const expenseBreakdown = {};

  transactions.forEach(t => {
    if (t.bucket === 'income') {
      totalIncome += t.amount;
    } else {
      totalExpense += t.amount;
      const cat = t.subcategory || 'Uncategorized';
      expenseBreakdown[cat] = (expenseBreakdown[cat] || 0) + t.amount;
    }
  });

  const netBalance = totalIncome - totalExpense;

  // Update summaries
  document.getElementById('reports-total-income').textContent = formatCurrency(totalIncome);
  document.getElementById('reports-total-expense').textContent = formatCurrency(totalExpense);
  document.getElementById('reports-net-balance').textContent = formatCurrency(netBalance);

  const netCard = document.querySelector('.summary-card.net');
  if (netBalance >= 0) {
    netCard.style.background = 'var(--green-light)';
  } else {
    netCard.style.background = 'var(--red-light)';
  }

  // Render budget health row
  await renderBudgetHealth(transactions, ymStr);

  // 1. Doughnut Chart — Expense breakdown (Type check bug resolved: passed raw transactions array)
  renderPieChart(transactions);

  // 2. Bar Chart — 6 Months Income vs Expense
  await renderBarChart();
}

function renderPieChart(transactions) {
  if (state.reports.pieChart) {
    state.reports.pieChart.destroy();
  }

  const actuals = { Needs: 0, Wants: 0, Savings: 0 };
  transactions.forEach(t => {
    if (t.bucket === 'needs') actuals.Needs += t.amount;
    else if (t.bucket === 'wants') actuals.Wants += t.amount;
    else if (t.bucket === 'savings') actuals.Savings += t.amount;
  });

  const buckets = Object.keys(actuals);
  const totals = Object.values(actuals);
  const nonZero = totals.some(t => t > 0);

  const ctx = document.getElementById('reports-pie-chart').getContext('2d');

  if (!nonZero) {
    state.reports.pieChart = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['No Activity'],
        datasets: [{
          data: [1],
          backgroundColor: ['#e8e4db'],
          borderWidth: 1
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: { font: { family: 'DM Sans', size: 12 } }
          }
        }
      }
    });
    return;
  }

  // Filter out zero categories so the chart legend is clean!
  const finalLabels = [];
  const finalData = [];
  const finalColors = [];

  const colorMap = {
    Needs: '#1b40d3',
    Wants: '#8f5600',
    Savings: '#7c3aed'
  };

  buckets.forEach((b, idx) => {
    if (totals[idx] > 0) {
      finalLabels.push(b);
      finalData.push(totals[idx]);
      finalColors.push(colorMap[b]);
    }
  });

  state.reports.pieChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: finalLabels,
      datasets: [{
        data: finalData,
        backgroundColor: finalColors,
        borderWidth: 1
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            font: { family: 'IBM Plex Mono', size: 11 },
            boxWidth: 12
          }
        },
        tooltip: {
          callbacks: {
            label: function(context) {
              const val = context.raw;
              return ` ₹${val.toLocaleString('en-IN')}`;
            }
          }
        }
      }
    }
  });
}

let barChartRenderId = 0;
async function renderBarChart() {
  const currentRenderId = ++barChartRenderId; // Anti-race condition counter
  const labels = [];
  const incomes = [];
  const needs = [];
  const wants = [];
  const savings = [];

  const today = new Date();
  const monthOffsets = [5, 4, 3, 2, 1, 0];

  // Fix Graph Order Scrambling: Chronologically index arrays
  const queries = monthOffsets.map((offset, index) => {
    const d = new Date(today.getFullYear(), today.getMonth() - offset, 1);
    const ymStr = getYearMonthString(d);
    const label = d.toLocaleDateString('en-US', { month: 'short' });
    
    labels[index] = label;
    
    return db.transactions
      .where('date')
      .startsWith(ymStr)
      .toArray()
      .then(list => {
        const activeList = list.filter(t => !t.deleted);
        let inc = 0;
        let nds = 0;
        let wnt = 0;
        let svg = 0;
        activeList.forEach(t => {
          if (t.bucket === 'income') inc += t.amount;
          else if (t.bucket === 'needs') nds += t.amount;
          else if (t.bucket === 'wants') wnt += t.amount;
          else if (t.bucket === 'savings') svg += t.amount;
        });
        incomes[index] = inc;
        needs[index] = nds;
        wants[index] = wnt;
        savings[index] = svg;
      });
  });

  await Promise.all(queries);

  // Guard against tab switch race during async queries
  if (state.currentTab !== 'reports') return;

  // Verify that this is the latest click render.
  if (currentRenderId !== barChartRenderId) return;

  // Clean async memory leak: call destroy after async await resolves!
  if (state.reports.barChart) {
    state.reports.barChart.destroy();
  }

  const ctx = document.getElementById('reports-bar-chart').getContext('2d');
  state.reports.barChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels,
      datasets: [
        {
          label: 'Income',
          data: incomes,
          backgroundColor: '#135d38', // green
          borderRadius: 4
        },
        {
          label: 'Needs',
          data: needs,
          backgroundColor: '#1b40d3', // blue
          borderRadius: 4
        },
        {
          label: 'Wants',
          data: wants,
          backgroundColor: '#c27806', // amber
          borderRadius: 4
        },
        {
          label: 'Savings',
          data: savings,
          backgroundColor: '#7c3aed', // purple
          borderRadius: 4
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false, // Throttled animation saves battery
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            font: { family: 'IBM Plex Mono', size: 9 },
            callback: function(value) { return '₹' + value; }
          },
          grid: { color: 'rgba(0,0,0,0.05)' }
        },
        x: {
          ticks: { font: { family: 'DM Sans', size: 10 } },
          grid: { display: false }
        }
      },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { font: { family: 'DM Sans', size: 11 }, boxWidth: 12 }
        }
      }
    }
  });
}

// Reports Month Navigation Switcher Actions
function changeReportsMonth(direction) {
  const d = state.reports.currentDate;
  state.reports.currentDate = new Date(d.getFullYear(), d.getMonth() + direction, 1);
  loadReports();
}

// ----------------------------------------------------
// 7. Settings View (Categories, Budgets, JSON Data)
// ----------------------------------------------------
async function loadSettings() {
  await renderSettingsSubcategories();
}

function updateIncomeTargetsPreview(income) {
  const previewEl = document.getElementById('settings-income-targets-preview');
  if (!previewEl) return;
  const needs = Math.round(income * 0.50);
  const wants = Math.round(income * 0.20);
  const savings = Math.round(income * 0.30);
  previewEl.textContent = `Needs: ${formatCurrency(needs)} · Wants: ${formatCurrency(wants)} · Savings: ${formatCurrency(savings)}`;
}

async function saveMonthlyIncome() {
  const incomeInput = document.getElementById('settings-income-input');
  if (!incomeInput) return;
  const val = Number(incomeInput.value);
  try {
    await saveSetting('monthlyIncome', val);
    updateIncomeTargetsPreview(val);
  } catch (err) {
    handleStorageError(err, "Save Settings Income");
  }
}

async function renderSettingsSubcategories() {
  const listEl = document.getElementById('settings-categories-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const list = (await db.subcategories
    .where('bucket')
    .equals(state.settings.bucket)
    .toArray()).filter(s => !s.deleted);

  const fragment = document.createDocumentFragment(); 
  list.forEach(s => {
    const itemDiv = document.createElement('div');
    itemDiv.className = 'manager-item';
    
    itemDiv.innerHTML = `
      <span class="manager-item-name">${escapeHTML(s.name)}</span>
      <button class="btn-delete-item" data-id="${s.id}" data-name="${escapeHTML(s.name)}" aria-label="Delete subcategory ${escapeHTML(s.name)}">
        <svg viewBox="0 0 24 24"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
      </button>
    `;

    itemDiv.querySelector('.btn-delete-item').addEventListener('click', async (e) => {
      const id = e.currentTarget.dataset.id;
      const name = e.currentTarget.dataset.name;
      await deleteSubcategory(id, name);
    });

    fragment.appendChild(itemDiv);
  });
  listEl.appendChild(fragment);
}

async function addSubcategory() {
  const input = document.getElementById('settings-new-cat-input');
  if (!input) return;
  const name = input.value.trim();

  if (!name) {
    alert('pls enter a subcategory name');
    return;
  }

  // Check duplicate in-memory
  const exists = (await db.subcategories
    .where('bucket')
    .equals(state.settings.bucket)
    .toArray())
    .filter(s => !s.deleted && s.name.toLowerCase() === name.toLowerCase())[0];

  if (exists) {
    alert('this subcategory name already exists in this bucket!');
    return;
  }

  try {
    await db.subcategories.add({
      id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
      name: name,
      bucket: state.settings.bucket,
      deleted: 0
    });
    input.value = '';
    await renderSettingsSubcategories();
  } catch (err) {
    handleStorageError(err, "Add Subcategory");
  }
}

async function deleteSubcategory(id, name) {
  // Check active transactions
  const txCount = (await db.transactions
    .where('subcategory')
    .equals(name)
    .and(t => t.bucket === state.settings.bucket)
    .toArray()).filter(t => !t.deleted).length;

  if (txCount > 0) {
    const proceed = confirm(`⚠️ Warning: There are ${txCount} transaction(s) logged under "${name}". If you delete this subcategory, these logs will remain but their subcategory classification will be orphaned. Do you want to proceed?`);
    if (!proceed) return;
  }

  try {
    await db.subcategories.update(id, { deleted: 1 });
    await renderSettingsSubcategories();
  } catch (err) {
    handleStorageError(err, "Delete Subcategory");
  }
}

// ----------------------------------------------------
// 8. JSON Data Backup, Safety Auto-Export, & Restore
// ----------------------------------------------------
async function buildBackupString() {
  const transactions = await db.transactions.toArray();
  const subcategories = await db.subcategories.toArray();
  const settings = await db.settings.toArray();
  const borrows = await db.borrows.toArray();
  const recurring = await db.recurring.toArray();

  const payload = {
    app: 'hamster',
    version: 4,
    exportedAt: new Date().toISOString(),
    transactions: transactions,
    subcategories: subcategories,
    settings: settings,
    borrows: borrows,
    recurring: recurring
  };

  return JSON.stringify(payload, null, 2);
}

// Triggers a download of the given JSON string. Returns true on success.
function downloadBackupString(dataStr) {
  const prefixInput = document.getElementById('settings-backup-prefix');
  const filePrefix = (prefixInput && prefixInput.value.trim()) || 'hamster_backup';

  const blob = new Blob([dataStr], { type: 'application/json;charset=utf-8' });
  const dataUri = URL.createObjectURL(blob);

  const today = new Date().toISOString().split('T')[0];
  const filename = `${filePrefix}_v4_${today}.json`;

  const link = document.createElement('a');
  link.setAttribute('href', dataUri);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => URL.revokeObjectURL(dataUri), 150);
  return true;
}

async function exportDataToJSON() {
  const dataStr = await buildBackupString();
  return downloadBackupString(dataStr);
}

function triggerImportFileSelector() {
  document.getElementById('import-file-selector').click();
}

// Validate & Self-Heal Legacy imports (reinforced with UUID constraint n smart bucket mapping)
function normalizeAndValidateBackup(data) {
  if (!data || typeof data !== 'object') return null;
  if (data.app !== 'hamster') return null;

  const defaultSubcatMap = {
    'salary': 'income', 'freelance': 'income', 'other': 'income',
    'rent': 'needs', 'food': 'needs', 'transport': 'needs', 'bills': 'needs', 'health': 'needs', 'groceries': 'needs', 'other needs': 'needs',
    'shopping': 'wants', 'dining out': 'wants', 'entertainment': 'wants', 'travel': 'wants', 'other wants': 'wants',
    'emergency fund': 'savings', 'retirement': 'savings', 'investments': 'savings', 'other savings': 'savings'
  };

  const safeBucket = (raw) => VALID_BUCKETS.includes(raw) ? raw : 'needs';

  // Let's check version
  const version = Number(data.version || 1);

  if (version >= 3) {
    // Direct validation of V3 schema
    if (!Array.isArray(data.transactions) || !Array.isArray(data.subcategories) || !Array.isArray(data.settings)) return null;

    const normalizedTx = [];
    for (const tx of data.transactions) {
      if (!tx || typeof tx !== 'object') continue;
      const bucket = safeBucket(String(tx.bucket || 'needs').trim());
      const subcat = String(tx.subcategory || 'Other').trim();
      const amount = Math.round(Number(tx.amount || 0));
      const date = String(tx.date || '').trim();
      if (!Number.isFinite(amount) || amount <= 0 || !date) continue;
      const dateParts = date.split('-');
      if (dateParts.length !== 3) continue;
      const yearMonth = tx.yearMonth || `${dateParts[0]}-${dateParts[1].padStart(2, '0')}`;

      normalizedTx.push({
        id: (typeof tx.id === 'string' && tx.id.length > 20) ? tx.id : (crypto.randomUUID ? crypto.randomUUID() : generateUUID()),
        bucket: bucket,
        subcategory: subcat,
        amount: amount,
        note: String(tx.note || subcat).trim(),
        date: date,
        yearMonth: yearMonth,
        deleted: tx.deleted !== undefined ? Number(tx.deleted) : 0,
        createdAt: tx.createdAt || Date.now(),
        updatedAt: tx.updatedAt || Date.now()
      });
    }

    const normalizedSubcats = [];
    for (const s of data.subcategories) {
      if (!s || typeof s !== 'object') continue;
      const name = String(s.name || '').trim();
      const bucket = safeBucket(String(s.bucket || 'needs').trim());
      if (!name) continue;
      normalizedSubcats.push({
        id: (typeof s.id === 'string' && s.id.length > 20) ? s.id : (crypto.randomUUID ? crypto.randomUUID() : generateUUID()),
        name: name,
        bucket: bucket,
        deleted: s.deleted !== undefined ? Number(s.deleted) : 0,
        createdAt: s.createdAt || Date.now(),
        updatedAt: s.updatedAt || Date.now()
      });
    }

    const normalizedSettings = [];
    for (const set of data.settings) {
      if (!set || typeof set !== 'object') continue;
      const key = String(set.key || '').trim();
      if (!key) continue;
      let value = set.value;
      // Coerce known numeric settings; reject non-finite/negative
      if (key === 'monthlyIncome') {
        value = Number(value);
        if (!Number.isFinite(value) || value < 0) value = 0;
      }
      normalizedSettings.push({
        key: key,
        value: value
      });
    }

    return {
      version: 3,
      transactions: normalizedTx,
      subcategories: normalizedSubcats,
      settings: normalizedSettings,
      borrows: normalizeBorrows(data.borrows),
      recurring: normalizeRecurring(data.recurring)
    };
  } else {
    // Migrate V1/V2 schema to V3 schema
    if (!Array.isArray(data.transactions) || !Array.isArray(data.categories)) return null;

    // Migrate Categories to Subcategories
    const normalizedSubcats = [];
    for (const c of data.categories) {
      if (!c || typeof c !== 'object') continue;
      const name = String(c.name || '').trim();
      const type = String(c.type || 'expense').trim();
      if (!name) continue;
      normalizedSubcats.push({
        id: (typeof c.id === 'string' && c.id.length > 20) ? c.id : (crypto.randomUUID ? crypto.randomUUID() : generateUUID()),
        name: name,
        bucket: type === 'income' ? 'income' : (defaultSubcatMap[name.toLowerCase()] || 'needs'),
        deleted: c.deleted !== undefined ? Number(c.deleted) : 0,
        createdAt: c.createdAt || Date.now(),
        updatedAt: c.updatedAt || Date.now()
      });
    }

    // Migrate Transactions
    const normalizedTx = [];
    for (const tx of data.transactions) {
      if (!tx || typeof tx !== 'object') continue;
      const category = String(tx.category || 'Other').trim();
      const amount = Math.round(Number(tx.amount || 0));
      const type = String(tx.type || 'expense').trim();
      const date = String(tx.date || '').trim();
      if (amount <= 0 || !date) continue;
      const dateParts = date.split('-');
      if (dateParts.length !== 3) continue;
      const yearMonth = tx.yearMonth || `${dateParts[0]}-${dateParts[1].padStart(2, '0')}`;

      normalizedTx.push({
        id: (typeof tx.id === 'string' && tx.id.length > 20) ? tx.id : (crypto.randomUUID ? crypto.randomUUID() : generateUUID()),
        bucket: type === 'income' ? 'income' : (defaultSubcatMap[category.toLowerCase()] || 'needs'),
        subcategory: category,
        amount: amount,
        note: String(tx.note || category).trim(),
        date: date,
        yearMonth: yearMonth,
        deleted: tx.deleted !== undefined ? Number(tx.deleted) : 0,
        createdAt: tx.createdAt || Date.now(),
        updatedAt: tx.updatedAt || Date.now()
      });
    }

    return {
      version: 3,
      transactions: normalizedTx,
      subcategories: normalizedSubcats,
      settings: [],
      borrows: [],
      recurring: []
    };
  }
}

function normalizeBorrows(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const b of arr) {
    if (!b || typeof b !== 'object') continue;
    const amount = Math.round(Number(b.amount || 0));
    const dateBorrowed = String(b.dateBorrowed || '').trim();
    if (!Number.isFinite(amount) || amount <= 0 || !dateBorrowed) continue;
    out.push({
      id: (typeof b.id === 'string' && b.id.length > 20) ? b.id : (crypto.randomUUID ? crypto.randomUUID() : generateUUID()),
      amount: amount,
      dateBorrowed: dateBorrowed,
      note: String(b.note || '').trim(),
      closedAt: (typeof b.closedAt === 'number' && Number.isFinite(b.closedAt)) ? b.closedAt : null,
      deleted: b.deleted !== undefined ? Number(b.deleted) : 0,
      createdAt: b.createdAt || Date.now(),
      updatedAt: b.updatedAt || Date.now()
    });
  }
  return out;
}

function normalizeRecurring(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const r of arr) {
    if (!r || typeof r !== 'object') continue;
    const name = String(r.name || '').trim();
    const amount = Math.round(Number(r.amount || 0));
    if (!name || !Number.isFinite(amount) || amount <= 0) continue;
    const endYear = Number(r.endYear);
    const endMonth = Number(r.endMonth);
    out.push({
      id: (typeof r.id === 'string' && r.id.length > 20) ? r.id : (crypto.randomUUID ? crypto.randomUUID() : generateUUID()),
      name: name,
      amount: amount,
      bucket: VALID_BUCKETS.includes(String(r.bucket || '').trim()) ? String(r.bucket).trim() : 'needs',
      subcategory: String(r.subcategory || 'Other').trim(),
      endYear: Number.isFinite(endYear) ? endYear : new Date().getFullYear(),
      endMonth: (Number.isFinite(endMonth) && endMonth >= 1 && endMonth <= 12) ? endMonth : 12,
      lastFilledYM: typeof r.lastFilledYM === 'string' ? r.lastFilledYM : null,
      closedAt: (typeof r.closedAt === 'number' && Number.isFinite(r.closedAt)) ? r.closedAt : null,
      deleted: r.deleted !== undefined ? Number(r.deleted) : 0,
      createdAt: r.createdAt || Date.now(),
      updatedAt: r.updatedAt || Date.now()
    });
  }
  return out;
}

async function handleImportFile(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    let importBtnHTML = '';
    try {
      const parsed = JSON.parse(e.target.result);
      const normalized = normalizeAndValidateBackup(parsed);
      
      if (!normalized) {
        alert('🚨 Invalid backup file! structure is corrupt.');
        return;
      }

      const overwrite = confirm('Importing backup will OVERWRITE your current local transactions, subcategories, and settings. Do you want to proceed?');
      if (!overwrite) return;

      const importBtn = document.getElementById('btn-import-data');
      importBtnHTML = importBtn ? importBtn.innerHTML : '';
      if (importBtn) {
        importBtn.disabled = true;
        importBtn.textContent = 'Restoring…';
      }

      // Re-seed defaults if subcategories list was empty
      if (normalized.subcategories.length === 0) {
        normalized.subcategories = DEFAULT_SUBCATEGORIES.map(s => ({
          id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
          name: s.name,
          bucket: s.bucket,
          deleted: 0,
          createdAt: Date.now(),
          updatedAt: Date.now()
        }));
      }

      await db.transaction('rw', [db.transactions, db.subcategories, db.settings, db.borrows, db.recurring], async () => {
        for (const remoteTx of normalized.transactions) {
          const localTx = await db.transactions.get(remoteTx.id);
          if (!localTx) {
            await db.transactions.add(remoteTx);
          } else if (remoteTx.updatedAt > (localTx.updatedAt || 0)) {
            await db.transactions.put(remoteTx);
          }
        }
        for (const remoteSc of normalized.subcategories) {
          const existingLocalByName = await db.subcategories
            .where('name').equalsIgnoreCase(remoteSc.name)
            .filter(s => s.bucket === remoteSc.bucket).first();
          if (existingLocalByName) {
            if (remoteSc.updatedAt > (existingLocalByName.updatedAt || 0)) {
              await db.subcategories.update(existingLocalByName.id, {
                deleted: remoteSc.deleted,
                updatedAt: remoteSc.updatedAt,
                createdAt: Math.min(existingLocalByName.createdAt, remoteSc.createdAt)
              });
            }
          } else {
            const localSc = await db.subcategories.get(remoteSc.id);
            if (!localSc) await db.subcategories.add(remoteSc);
            else if (remoteSc.updatedAt > (localSc.updatedAt || 0)) await db.subcategories.put(remoteSc);
          }
        }
        for (const remoteSet of normalized.settings) {
          await db.settings.put(remoteSet);
        }
        for (const b of (normalized.borrows || [])) {
          const local = await db.borrows.get(b.id);
          if (!local) await db.borrows.add(b);
          else if ((b.updatedAt || 0) > (local.updatedAt || 0)) await db.borrows.put(b);
        }
        for (const r of (normalized.recurring || [])) {
          const local = await db.recurring.get(r.id);
          if (!local) await db.recurring.add(r);
          else if ((r.updatedAt || 0) > (local.updatedAt || 0)) await db.recurring.put(r);
        }
      });

      if (importBtn) {
        importBtn.disabled = false;
        importBtn.innerHTML = importBtnHTML;
      }

      alert('🎉 Data restored successfully from backup!');
      switchTab(state.currentTab);
    } catch (err) {
      const importBtn = document.getElementById('btn-import-data');
      if (importBtn) {
        importBtn.disabled = false;
        if (importBtnHTML) importBtn.innerHTML = importBtnHTML;
      }
      alert('🚨 Fail to import backup: ' + err.message);
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

// Safety clear: auto-export Blob download
async function safetyPreWipeClear() {
  if (confirm('🚨 Warning: This will clear all transactions, subcategories, settings, borrows, and recurring expenses. App will seed defaults and auto-download a copy of your backup first. Continue?')) {
    try {
      // 1. Build backup once, stash a recovery copy that survives the wipe, then download.
      const backupStr = await buildBackupString();
      try {
        localStorage.setItem('hamster_last_wipe_backup', backupStr);
        localStorage.setItem('hamster_last_wipe_backup_at', new Date().toISOString());
      } catch (e) {
        // localStorage may be full/unavailable; download is still the primary path.
      }
      downloadBackupString(backupStr);

      // 2. Wipe database
      await db.transaction('rw', [db.transactions, db.subcategories, db.settings, db.borrows, db.recurring], async () => {
        await db.transactions.clear();
        await db.subcategories.clear();
        await db.settings.clear();
        await db.borrows.clear();
        await db.recurring.clear();
      });

      // 3. Re-seed default subcategories
      await seedDefaultSubcategories();

      alert('🎉 Database wiped. Recovery backup downloaded to your Downloads folder (and a copy kept in-app until your next wipe).');
      switchTab('home');
    } catch (err) {
      handleStorageError(err, "Safety PreWipe Clear");
    }
  }
}

// ----------------------------------------------------
// 9. Startup & Listeners Setup
// ----------------------------------------------------
document.addEventListener('DOMContentLoaded', async () => {
  const success = await initDB();
  if (success) {
    switchTab('home');
  } else {
    showFatalError('Hamster startup failed', 'The database could not be initialized. This might be a version mismatch or restricted browser storage settings.');
    return;
  }

  // Bind Tab Navigation Taps
  document.querySelectorAll('.bottom-nav button').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const tab = e.currentTarget.dataset.tab;
      switchTab(tab);
    });
  });

  // Bind Bucket Sidebar Buttons (includes borrow + recurring)
  const allSidebarBuckets = ['needs', 'wants', 'savings', 'income', 'borrow', 'recurring'];
  allSidebarBuckets.forEach(b => {
    const btn = document.getElementById(`bucket-btn-${b}`);
    if (btn) {
      btn.addEventListener('click', () => {
        switchHomeSidebar(b);
      });
    }
  });

  // Bind Numpad button clicks
  document.querySelectorAll('.numpad-grid button').forEach(btn => {
    btn.addEventListener('click', (e) => {
      handleNumpadPress(e.currentTarget.dataset.val);
    });
  });

  // Home entry actions
  document.getElementById('btn-home-add').addEventListener('click', saveHomeTransaction);

  // Bind keydown on note input to intercept physical Enter (Keyboard submission upgrade)
  document.getElementById('home-note-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveHomeTransaction();
    }
  });

  // History filters
  document.querySelectorAll('.history-filters button').forEach(btn => {
    btn.addEventListener('click', (e) => {
      document.querySelectorAll('.history-filters button').forEach(b => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      state.history.filter = e.currentTarget.dataset.filter;
      loadHistory();
    });
  });

  // Transaction edit drawer actions
  document.getElementById('btn-drawer-close').addEventListener('click', closeEditDrawer);
  document.getElementById('edit-drawer-overlay').addEventListener('click', closeEditDrawer);
  document.getElementById('btn-drawer-save').addEventListener('click', saveEditedTransaction);
  document.getElementById('btn-drawer-delete').addEventListener('click', deleteTransaction);

  // Borrow drawer actions
  document.getElementById('btn-borrow-add').addEventListener('click', openBorrowDrawer);
  document.getElementById('btn-borrow-drawer-close').addEventListener('click', closeBorrowDrawer);
  document.getElementById('borrow-drawer-overlay').addEventListener('click', closeBorrowDrawer);
  document.getElementById('btn-borrow-drawer-save').addEventListener('click', saveBorrow);

  // Recurring drawer actions
  document.getElementById('btn-recurring-add').addEventListener('click', () => openRecurringDrawer(null));
  document.getElementById('btn-recurring-drawer-close').addEventListener('click', closeRecurringDrawer);
  document.getElementById('recurring-drawer-overlay').addEventListener('click', closeRecurringDrawer);
  document.getElementById('btn-recurring-drawer-save').addEventListener('click', saveRecurring);

  // Reports month switcher actions
  document.getElementById('reports-prev-month').addEventListener('click', () => changeReportsMonth(-1));
  document.getElementById('reports-next-month').addEventListener('click', () => changeReportsMonth(1));

  // Settings toggles & managers
  const incomeInput = document.getElementById('settings-income-input');
  if (incomeInput) {
    incomeInput.addEventListener('blur', saveMonthlyIncome);
    incomeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveMonthlyIncome();
        incomeInput.blur();
      }
    });
  }

  const settingsTabs = ['needs', 'wants', 'savings', 'income'];
  settingsTabs.forEach(b => {
    const btn = document.getElementById(`settings-tab-${b}`);
    if (btn) {
      btn.addEventListener('click', () => {
        state.settings.bucket = b;
        settingsTabs.forEach(x => {
          const t = document.getElementById(`settings-tab-${x}`);
          t.classList.remove('active');
          t.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        renderSettingsSubcategories();
      });
    }
  });

  document.getElementById('btn-settings-add-cat').addEventListener('click', addSubcategory);

  // Backup events
  document.getElementById('btn-export-data').addEventListener('click', exportDataToJSON);
  document.getElementById('btn-import-data').addEventListener('click', triggerImportFileSelector);
  document.getElementById('import-file-selector').addEventListener('change', handleImportFile);
  document.getElementById('btn-clear-database').addEventListener('click', safetyPreWipeClear);

  // Check for updates event
  const updateBtn = document.getElementById('btn-check-updates');
  if (updateBtn) {
    updateBtn.addEventListener('click', async () => {
      if ('serviceWorker' in navigator) {
        try {
          updateBtn.disabled = true;
          const originalText = updateBtn.innerHTML;
          updateBtn.textContent = 'Checking...';
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) {
            let updateFound = false;
            const onUpdateFound = () => { updateFound = true; };
            reg.addEventListener('updatefound', onUpdateFound);
            
            await reg.update();
            
            // Wait 1.5 seconds to see if there's any statechange to installing or updatefound
            await new Promise(resolve => setTimeout(resolve, 1500));
            reg.removeEventListener('updatefound', onUpdateFound);
            
            if (!updateFound && !reg.installing && !reg.waiting) {
              alert('Hamster is up to date! (v' + APP_VERSION + ')');
            }
          } else {
            alert('No active service worker found.');
          }
          updateBtn.disabled = false;
          updateBtn.innerHTML = originalText;
        } catch (err) {
          alert('Check update failed: ' + err.message);
          updateBtn.disabled = false;
          updateBtn.innerHTML = originalText;
        }
      } else {
        alert('Updates not supported in this browser.');
      }
    });
  }

  // Handle App shortcuts or deep URL parameters (?action=add or ?tab=history)
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('action') === 'add') {
    switchTab('home');
    // Quick-add deep link: drop the user straight onto the amount/note entry.
    setTimeout(() => {
      const noteInput = document.getElementById('home-note-input');
      if (noteInput) {
        noteInput.scrollIntoView({ block: 'center' });
        noteInput.focus();
      }
    }, 100);
  } else if (urlParams.get('tab') === 'history') {
    switchTab('history');
  }

  // Android Visual Viewport API: Keyboard drawer overlay, cached selectors, rAF throttled resize n scroll observer
  if (window.visualViewport) {
    const bottomNav = document.querySelector('.bottom-nav');
    const editDrawer = document.getElementById('edit-drawer');
    
    let wasKeyboardOpen = null;
    const updateDrawerPosition = () => {
      const isKeyboardOpen = window.visualViewport.height < window.innerHeight * 0.85;
      
      // Skip DOM writes if keyboard state has not transitioned
      if (isKeyboardOpen !== wasKeyboardOpen) {
        wasKeyboardOpen = isKeyboardOpen;
        if (bottomNav) {
          bottomNav.style.display = isKeyboardOpen ? 'none' : 'flex';
        }
      }
      
      if (editDrawer && editDrawer.classList.contains('active')) {
        if (isKeyboardOpen) {
          // Precise math accounts for screen scroll offsets (visualViewport.offsetTop)
          const offset = window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop;
          editDrawer.style.transform = `translate(-50%, -${offset}px)`;
          // Cap max height so it does not overflow tiny screens
          editDrawer.style.maxHeight = `${window.visualViewport.height - 20}px`;
        } else {
          editDrawer.style.transform = '';
          editDrawer.style.maxHeight = '';
        }
      }
    };

    let viewportTimeout;
    const throttledViewportHandler = () => {
      if (viewportTimeout) cancelAnimationFrame(viewportTimeout);
      viewportTimeout = requestAnimationFrame(updateDrawerPosition);
    };

    window.visualViewport.addEventListener('resize', throttledViewportHandler);
    window.visualViewport.addEventListener('scroll', throttledViewportHandler);
  }

  // Unified Desktop physical keyboard hooks n Accessibility close traps
  window.addEventListener('keydown', (e) => {
    const editDrawer = document.getElementById('edit-drawer');
    const isDrawerOpen = editDrawer && editDrawer.classList.contains('active');
    
    // Global Escape Key to close modal drawers (WCAG 2.1 compliance)
    if (isDrawerOpen && e.key === 'Escape') {
      closeEditDrawer();
      return;
    }
    if (e.key === 'Escape') {
      const borrowDrawer = document.getElementById('borrow-drawer');
      const recurringDrawer = document.getElementById('recurring-drawer');
      if (borrowDrawer && borrowDrawer.classList.contains('active')) {
        closeBorrowDrawer();
        return;
      }
      if (recurringDrawer && recurringDrawer.classList.contains('active')) {
        closeRecurringDrawer();
        return;
      }
    }

    // Global Alt + 1-4 Navigation Tab Shortcuts
    if (e.altKey && e.key >= '1' && e.key <= '4') {
      const tabs = ['home', 'history', 'reports', 'settings'];
      switchTab(tabs[Number(e.key) - 1]);
      return;
    }

    // Home Tab keyboard numeric amount entry hooks
    if (state.currentTab === 'home' && !isDrawerOpen) {
      const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
      // Fix: Don't block buttons (like category chips), only block inputs/textareas to allow fluid typing
      const isTextInput = activeTag === 'input' || activeTag === 'textarea';
      
      if (!isTextInput) {
        if (e.key >= '0' && e.key <= '9') {
          handleNumpadPress(e.key);
        } else if (e.key === 'Backspace') {
          handleNumpadPress('⌫');
        } else if (e.key === 'Escape' || e.key === 'c' || e.key === 'C') {
          handleNumpadPress('C');
        } else if (e.key === 'Enter') {
          if (activeTag !== 'button') {
            saveHomeTransaction();
          }
        }
      }
    }
  });

  // Shared focus trap for all modal drawers (WCAG 2.4.3)
  ['edit-drawer', 'borrow-drawer', 'recurring-drawer'].forEach((drawerId) => {
    const drawerEl = document.getElementById(drawerId);
    if (drawerEl) drawerEl.addEventListener('keydown', trapDrawerFocus);
  });

  // Energy saving: Page Visibility state observer
  let lastForegroundSync = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      console.log("🔋 App in background: suspending active processes.");
    } else {
      // Throttle: avoid expensive view/chart rebuilds on rapid focus flicker.
      const now = Date.now();
      if (now - lastForegroundSync < 30000) return;
      lastForegroundSync = now;
      console.log("🔋 App in foreground: resuming processes & syncing database views.");
      switchTab(state.currentTab);
    }
  });
});

// PWA Install Prompt Handler
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  showInstallBanner();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  const banner = document.getElementById('pwa-install-banner');
  if (banner) banner.remove();
});

function showInstallBanner() {
  if (document.getElementById('pwa-install-banner')) return;
  const banner = document.createElement('div');
  banner.id = 'pwa-install-banner';
  banner.style = 'position:fixed;bottom:80px;left:16px;right:16px;background:#1b40d3;color:white;padding:14px 16px;border-radius:var(--radius-md);display:flex;justify-content:space-between;align-items:center;z-index:9999;box-shadow:0 4px 20px rgba(27,64,211,0.35);';
  banner.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;">
      <span style="font-size:20px;">🐹</span>
      <div>
        <div style="font-family:var(--font-sans);font-size:13px;font-weight:700;">Install Hamster</div>
        <div style="font-family:var(--font-sans);font-size:11px;opacity:0.8;">Add to home screen</div>
      </div>
    </div>
    <div style="display:flex;gap:8px;">
      <button id="install-dismiss-btn" style="background:rgba(255,255,255,0.15);color:white;border:none;height:48px;padding:0 16px;border-radius:var(--radius-sm);font-family:var(--font-mono);font-weight:bold;font-size:11px;cursor:pointer;">NOT NOW</button>
      <button id="install-btn" style="background:white;color:#1b40d3;border:none;height:48px;padding:0 20px;border-radius:var(--radius-sm);font-family:var(--font-mono);font-weight:bold;font-size:12px;cursor:pointer;">INSTALL</button>
    </div>
  `;
  document.body.appendChild(banner);

  document.getElementById('install-btn').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    banner.remove();
  });

  document.getElementById('install-dismiss-btn').addEventListener('click', () => {
    banner.remove();
  });
}

// Reload prompter using controllerchange event mapping
let newWorker;
let refreshing = false;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./service-worker.js').then((reg) => {
    // Force check for updates on startup (bypasses 24h lazy check)
    reg.update().catch(() => {});

    // Handle worker already waiting on active load
    if (reg.waiting) {
      newWorker = reg.waiting;
      showUpdatePrompt();
    }
    
    reg.addEventListener('updatefound', () => {
      const installingWorker = reg.installing;
      installingWorker.addEventListener('statechange', () => {
        if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
          newWorker = installingWorker;
          showUpdatePrompt();
        }
      });
    });
  });
}

function showUpdatePrompt() {
  if (document.getElementById('pwa-update-banner')) return;

  const banner = document.createElement('div');
  banner.id = 'pwa-update-banner';
  banner.style = 'position:fixed;bottom:80px;left:16px;right:16px;background:#1b40d3;color:white;padding:12px;border-radius:var(--radius-md);display:flex;justify-content:space-between;align-items:center;z-index:9999;box-shadow:0 4px 16px rgba(27, 64, 211, 0.25);';
  banner.innerHTML = `
    <span style="font-family:var(--font-sans);font-size:13px;font-weight:600;">✨ New Hamster version ready!</span>
    <button id="reload-btn" style="background:white;color:#1b40d3;border:none;height:48px;padding:0 16px;border-radius:var(--radius-sm);font-family:var(--font-mono);font-weight:bold;font-size:12px;cursor:pointer;">RELOAD</button>
  `;
  document.body.appendChild(banner);
  
  document.getElementById('reload-btn').addEventListener('click', () => {
    if (newWorker) {
      newWorker.postMessage({ action: 'skipWaiting' });
    }
  });
}
