// ----------------------------------------------------
// Hamster PWA - Core App Controller & Database Setup
// ----------------------------------------------------

// ----------------------------------------------------
// XSS Escaper Helper (Security Expert recommendation)
// ----------------------------------------------------
function escapeHTML(str) {
  if (!str) return '';
  return String(str).replace(/[&<>'"]/g, tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag] || tag));
}

// ----------------------------------------------------
// 1. IndexedDB Setup via Dexie.js & Persistence Storage
// ----------------------------------------------------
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
});

// automatic uuid and sync properties hook setup (Sync Expert recommendation)
db.transactions.hook('creating', function(primKey, obj, transaction) {
  if (!obj.id) obj.id = crypto.randomUUID ? crypto.randomUUID() : generateUUID();
  obj.deleted = obj.deleted || 0;
  obj.createdAt = obj.createdAt || Date.now();
  obj.updatedAt = obj.updatedAt || Date.now();
});
db.transactions.hook('updating', function(mods, primKey, obj, transaction) {
  return { ...mods, updatedAt: Date.now() };
});

db.categories.hook('creating', function(primKey, obj, transaction) {
  if (!obj.id) obj.id = crypto.randomUUID ? crypto.randomUUID() : generateUUID();
  obj.deleted = obj.deleted || 0;
  obj.createdAt = obj.createdAt || Date.now();
  obj.updatedAt = obj.updatedAt || Date.now();
});
db.categories.hook('updating', function(mods, primKey, obj, transaction) {
  return { ...mods, updatedAt: Date.now() };
});

db.budgets.hook('creating', function(primKey, obj, transaction) {
  if (!obj.id) obj.id = crypto.randomUUID ? crypto.randomUUID() : generateUUID();
  obj.deleted = obj.deleted || 0;
  obj.createdAt = obj.createdAt || Date.now();
  obj.updatedAt = obj.updatedAt || Date.now();
});
db.budgets.hook('updating', function(mods, primKey, obj, transaction) {
  return { ...mods, updatedAt: Date.now() };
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

// Default category definitions
const DEFAULT_CATEGORIES = [
  { name: 'Food', type: 'expense' },
  { name: 'Transport', type: 'expense' },
  { name: 'Shopping', type: 'expense' },
  { name: 'Bills', type: 'expense' },
  { name: 'Health', type: 'expense' },
  { name: 'Entertainment', type: 'expense' },
  { name: 'Other', type: 'expense' },
  { name: 'Salary', type: 'income' },
  { name: 'Freelance', type: 'income' },
  { name: 'Other', type: 'income' }
];

async function seedDefaultCategories() {
  const activeCount = (await db.categories.toArray()).filter(c => !c.deleted).length;
  if (activeCount === 0) {
    // Generate UUIDs on creation to satisfy V2 schema
    const seeded = DEFAULT_CATEGORIES.map(c => ({
      id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
      name: c.name,
      type: c.type,
      deleted: 0,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }));
    await db.categories.bulkAdd(seeded);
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
    await seedDefaultCategories();
  } catch (err) {
    if (err.name === 'VersionError') {
      console.warn("Database version mismatch detected. Attempting self-healing recovery.");
      const proceed = confirm("🚨 A newer database structure exists than this app version supports. To prevent crashes, we may need to reload or clear cache. Proceed?");
      if (proceed) {
        try {
          await Dexie.delete('HamsterDB');
        } catch (delErr) {
          console.error("Failed to delete database on mismatch rollback", delErr);
        }
        window.location.reload();
        return;
      }
    }
    handleStorageError(err, "DB Init");
  }
}

// Helper: format numbers with commas
function formatCurrency(num) {
  return '₹' + Number(num).toLocaleString('en-IN');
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
    type: 'expense',
    category: '',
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
    type: 'expense' 
  }
};

// ----------------------------------------------------
// 3. Tab Switching Layout Control
// ----------------------------------------------------
function switchTab(tabId) {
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
  
  // Update UI highlights
  document.querySelectorAll('.nav-item').forEach(btn => {
    if (btn.dataset.tab === tabId) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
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
    renderHomeCategories();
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
  const today = new Date();
  const yearMonth = getYearMonthString(today);
  
  const transactions = (await db.transactions
    .where('date')
    .startsWith(yearMonth)
    .toArray()).filter(t => !t.deleted);

  let balance = 0;
  transactions.forEach(t => {
    if (t.type === 'income') balance += t.amount;
    else balance -= t.amount;
  });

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

async function renderHomeCategories() {
  const container = document.getElementById('home-category-grid');
  container.innerHTML = '';
  
  const list = (await db.categories
    .where('type')
    .equals(state.home.type)
    .toArray()).filter(c => !c.deleted);

  if (list.length > 0) {
    if (!state.home.category || !list.some(c => c.name === state.home.category)) {
      state.home.category = list[0].name;
    }

    const fragment = document.createDocumentFragment(); 
    list.forEach(c => {
      // Changed elements to native <button type="button"> for keyboard A11y
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'category-chip';
      chip.textContent = c.name;
      
      if (c.name === state.home.category) {
        chip.classList.add('active', state.home.type);
      }

      chip.addEventListener('click', () => {
        document.querySelectorAll('.category-chip').forEach(ch => ch.classList.remove('active', 'expense', 'income'));
        chip.classList.add('active', state.home.type);
        state.home.category = c.name;
      });

      fragment.appendChild(chip);
    });
    container.appendChild(fragment);
  } else {
    container.innerHTML = `<span style="grid-column: span 3; font-size: 13px; text-align: center; color: var(--color-subtext); padding: 12px 0;">No categories found. add in settings!</span>`;
    state.home.category = '';
  }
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

  if (!state.home.category) {
    alert('pls select or create a category in settings first');
    return;
  }

  const today = new Date();
  const yearMonth = getYearMonthString(today);
  const noteValue = document.getElementById('home-note-input').value.trim();

  // Fix localized date timezone calculation: Strictly local splits
  const localDateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const tx = {
    id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
    type: state.home.type,
    category: state.home.category,
    amount: amount,
    note: noteValue || state.home.category,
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
    renderHomeCategories();
  } catch (err) {
    handleStorageError(err, "Save Home Tx");
  }
}

// ----------------------------------------------------
// 5. Logs History View (Filters, Groupings, Budgets)
// ----------------------------------------------------
async function loadHistory() {
  const container = document.getElementById('history-list-container');
  container.innerHTML = '';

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
    txList = (await db.transactions.orderBy('date').reverse().toArray()).filter(t => !t.deleted);
  } else {
    txList = (await db.transactions
      .where('date')
      .startsWith(queryStartStr)
      .reverse()
      .toArray()).filter(t => !t.deleted);
  }

  if (txList.length === 0) {
    container.innerHTML = `<div style="text-align: center; color: var(--color-subtext); padding: 40px 0; font-size: 14px;">No transactions logged in this period.</div>`;
    return;
  }

  // Group transactions by category
  const groups = {};
  txList.forEach(t => {
    if (!groups[t.category]) {
      groups[t.category] = {
        category: t.category,
        type: t.type,
        total: 0,
        items: []
      };
    }
    groups[t.category].total += t.amount;
    groups[t.category].items.push(t);
  });

  // Load budgets to compute budget progress lines
  const budgetLimits = (await db.budgets.toArray()).filter(b => !b.deleted);
  const budgetMap = {};
  budgetLimits.forEach(b => {
    budgetMap[b.category] = b.limit;
  });

  const fragment = document.createDocumentFragment();

  // Render each group
  Object.keys(groups).forEach(catName => {
    const g = groups[catName];
    
    const groupDiv = document.createElement('div');
    groupDiv.className = 'history-group';

    const headerDiv = document.createElement('div');
    headerDiv.className = 'group-header';
    
    const colorClass = g.type === 'income' ? 'var(--green)' : 'var(--red)';
    
    // Secured dynamic HTML injections with escapeHTML helper
    headerDiv.innerHTML = `
      <span>${escapeHTML(g.category)}</span>
      <span class="group-sum" style="color: ${colorClass}">${formatCurrency(g.total)}</span>
    `;
    groupDiv.appendChild(headerDiv);

    // Budget line progress display (Expense only)
    if (g.type === 'expense' && budgetMap[g.category]) {
      const limit = budgetMap[g.category];
      const pct = Math.min(((g.total / limit) * 100), 100);
      
      let color = 'green';
      if (pct > 90) color = 'red';
      else if (pct > 70) color = 'yellow';

      const barWrapper = document.createElement('div');
      barWrapper.className = 'budget-bar-container';
      barWrapper.innerHTML = `<div class="budget-bar ${color}" style="width: ${pct}%"></div>`;
      
      const labelLimit = document.createElement('div');
      labelLimit.style = 'font-size: 10px; color: var(--color-subtext); margin-top: 2px; text-align: right; font-family: var(--font-mono);';
      labelLimit.textContent = `Spent: ${pct.toFixed(0)}% of ${formatCurrency(limit)}`;
      
      groupDiv.appendChild(barWrapper);
      groupDiv.appendChild(labelLimit);
    }

    // Individual logs list
    g.items.forEach(item => {
      const itemEl = document.createElement('div');
      itemEl.className = 'tx-item';
      
      // Fix Timezone Backward shift date parser: Local splits
      const [y, m, d] = item.date.split('-').map(Number);
      const formattedDate = new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      const txColorClass = item.type === 'income' ? 'income' : 'expense';
      const sign = item.type === 'income' ? '+' : '-';

      // Secured Dynamic innerHTML notes with escapeHTML
      itemEl.innerHTML = `
        <div class="tx-details">
          <span class="tx-note">${escapeHTML(item.note)}</span>
          <span class="tx-date">${formattedDate}</span>
        </div>
        <span class="tx-amount ${txColorClass}">${sign}${formatCurrency(item.amount)}</span>
      `;

      itemEl.addEventListener('click', () => {
        openEditDrawer(item);
      });

      groupDiv.appendChild(itemEl);
    });

    fragment.appendChild(groupDiv);
  });
  
  container.appendChild(fragment);
}

// Edit/Delete sliding drawer manager
function openEditDrawer(item) {
  document.getElementById('edit-tx-id').value = item.id;
  document.getElementById('edit-tx-amount').value = item.amount;
  document.getElementById('edit-tx-note').value = item.note;
  document.getElementById('edit-tx-date').value = item.date;

  document.getElementById('edit-drawer-overlay').classList.add('active');
  document.getElementById('edit-drawer').classList.add('active');
}

function closeEditDrawer() {
  document.getElementById('edit-drawer-overlay').classList.remove('active');
  const editDrawer = document.getElementById('edit-drawer');
  editDrawer.classList.remove('active');
  editDrawer.style.transform = ''; // clears viewport inline style to prevent Drawer stuck bug!
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur(); // dismisses dynamic keyboard focus safely
  }
}

async function saveEditedTransaction() {
  const id = document.getElementById('edit-tx-id').value;
  const amount = Number(document.getElementById('edit-tx-amount').value);
  const note = document.getElementById('edit-tx-note').value.trim();
  const date = document.getElementById('edit-tx-date').value;

  if (!amount || amount <= 0) {
    alert('pls enter a valid amount');
    return;
  }
  
  if (!date) {
    alert('pls pick a date');
    return;
  }

  const original = await db.transactions.get(id);
  if (!original) return;

  // Fix Timezone date shift split parser
  const [y, m, d] = date.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const yearMonth = getYearMonthString(dateObj);

  try {
    await db.transactions.update(id, {
      amount: amount,
      note: note || original.category,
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
// 6. Reports View & Chart.js Integration
// ----------------------------------------------------
function getMonthName(date) {
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

async function loadReports() {
  const rDate = state.reports.currentDate;
  const ymStr = getYearMonthString(rDate);

  document.getElementById('reports-month-label').textContent = getMonthName(rDate);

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
  const transactions = (await db.transactions
    .where('date')
    .startsWith(ymStr)
    .toArray()).filter(t => !t.deleted);

  let totalIncome = 0;
  let totalExpense = 0;
  
  const expenseBreakdown = {};

  transactions.forEach(t => {
    if (t.type === 'income') {
      totalIncome += t.amount;
    } else {
      totalExpense += t.amount;
      expenseBreakdown[t.category] = (expenseBreakdown[t.category] || 0) + t.amount;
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

  // 1. Doughnut Chart — Expense breakdown
  renderPieChart(expenseBreakdown);

  // 2. Bar Chart — 6 Months Income vs Expense
  await renderBarChart();
}

function renderPieChart(breakdown) {
  if (state.reports.pieChart) {
    state.reports.pieChart.destroy();
  }

  const categories = Object.keys(breakdown);
  const totals = Object.values(breakdown);

  const ctx = document.getElementById('reports-pie-chart').getContext('2d');

  if (categories.length === 0) {
    state.reports.pieChart = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['No Expenses'],
        datasets: [{
          data: [1],
          backgroundColor: ['#e8e4db'],
          borderWidth: 1
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false, // Turn off animation to save mobile CPU/battery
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

  const colors = ['#1b40d3', '#9e2315', '#135d38', '#f39c12', '#9b59b6', '#34495e', '#1abc9c', '#d35400'];

  state.reports.pieChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: categories,
      datasets: [{
        data: totals,
        backgroundColor: colors.slice(0, categories.length),
        borderWidth: 1
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false, // Throttled animation saves battery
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
  const expenses = [];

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
        let exp = 0;
        activeList.forEach(t => {
          if (t.type === 'income') inc += t.amount;
          else exp += t.amount;
        });
        incomes[index] = inc;
        expenses[index] = exp;
      });
  });

  await Promise.all(queries);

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
          backgroundColor: '#135d38',
          borderRadius: 4
        },
        {
          label: 'Expense',
          data: expenses,
          backgroundColor: '#9e2315',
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
  renderSettingsCategories();
  renderSettingsBudgets();
}

async function renderSettingsCategories() {
  const listEl = document.getElementById('settings-categories-list');
  listEl.innerHTML = '';

  const list = (await db.categories
    .where('type')
    .equals(state.settings.type)
    .toArray()).filter(c => !c.deleted);

  const fragment = document.createDocumentFragment(); 
  list.forEach(c => {
    const itemDiv = document.createElement('div');
    itemDiv.className = 'manager-item';
    
    // Secured innerHTML and attributes with escapeHTML and added ARIA buttons
    itemDiv.innerHTML = `
      <span class="manager-item-name">${escapeHTML(c.name)}</span>
      <button class="btn-delete-item" data-id="${c.id}" data-name="${escapeHTML(c.name)}" aria-label="Delete category ${escapeHTML(c.name)}">
        <svg viewBox="0 0 24 24"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
      </button>
    `;

    itemDiv.querySelector('.btn-delete-item').addEventListener('click', async (e) => {
      const id = e.currentTarget.dataset.id;
      const name = e.currentTarget.dataset.name;
      await deleteCategory(id, name);
    });

    fragment.appendChild(itemDiv);
  });
  listEl.appendChild(fragment);
}

async function addCategory() {
  const input = document.getElementById('settings-new-cat-input');
  const name = input.value.trim();

  if (!name) {
    alert('pls enter a category name');
    return;
  }

  // Fix Dexie compound query crash: Use safe in-memory validation
  const exists = (await db.categories
    .where('type')
    .equals(state.settings.type)
    .toArray())
    .filter(c => !c.deleted && c.name.toLowerCase() === name.toLowerCase())[0];

  if (exists) {
    alert('this category name already exists!');
    return;
  }

  try {
    await db.categories.add({
      id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
      name: name,
      type: state.settings.type,
      deleted: 0
    });
    input.value = '';
    renderSettingsCategories();
    
    if (state.settings.type === 'expense') {
      renderBudgetSelectOptions();
    }
  } catch (err) {
    handleStorageError(err, "Add Category");
  }
}

async function deleteCategory(id, name) {
  const txCount = (await db.transactions
    .where('category')
    .equals(name)
    .and(t => t.type === state.settings.type)
    .toArray()).filter(t => !t.deleted).length;

  if (txCount > 0) {
    const proceed = confirm(`⚠️ Warning: There are ${txCount} transaction(s) logged under "${name}". If you delete this category, these logs will remain but their category classification will be orphaned. Do you want to proceed?`);
    if (!proceed) return;
  }

  try {
    // Soft delete category
    await db.categories.update(id, { deleted: 1 });
    
    if (state.settings.type === 'expense') {
      const existingB = await db.budgets.where('category').equals(name).first();
      if (existingB) {
        await db.budgets.update(existingB.id, { deleted: 1 });
      }
    }

    renderSettingsCategories();
    renderSettingsBudgets();
  } catch (err) {
    handleStorageError(err, "Delete Category");
  }
}

// Budget setting manager
async function renderBudgetSelectOptions() {
  const select = document.getElementById('settings-budget-select');
  select.innerHTML = '';

  const list = (await db.categories
    .where('type')
    .equals('expense')
    .toArray()).filter(c => !c.deleted);

  const fragment = document.createDocumentFragment();
  list.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c.name;
    opt.textContent = c.name;
    fragment.appendChild(opt);
  });
  select.appendChild(fragment);
}

async function renderSettingsBudgets() {
  await renderBudgetSelectOptions();
  
  const listEl = document.getElementById('settings-budgets-list');
  listEl.innerHTML = '';

  const budgets = (await db.budgets.toArray()).filter(b => !b.deleted);

  if (budgets.length === 0) {
    listEl.innerHTML = `<span style="font-size: 13px; text-align: center; color: var(--color-subtext); padding: 12px 0;">No limits set yet.</span>`;
    return;
  }

  const fragment = document.createDocumentFragment(); 
  budgets.forEach(b => {
    const itemDiv = document.createElement('div');
    itemDiv.className = 'manager-item';
    
    // Secure dynamically generated items with escapeHTML (Removed double escaping inside aria-label)
    itemDiv.innerHTML = `
      <span class="manager-item-name">${escapeHTML(b.category)}</span>
      <div style="display: flex; align-items: center; gap: 10px;">
        <span class="manager-item-val">${formatCurrency(b.limit)}</span>
        <button class="btn-delete-item" data-id="${b.id}" data-category="${escapeHTML(b.category)}" aria-label="Delete budget limit for ${escapeHTML(b.category)}">
          <svg viewBox="0 0 24 24"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        </button>
      </div>
    `;

    itemDiv.querySelector('.btn-delete-item').addEventListener('click', async (e) => {
      const id = e.currentTarget.dataset.id;
      const category = e.currentTarget.dataset.category;
      if (confirm(`Remove monthly budget limit for ${category}?`)) {
        await db.budgets.update(id, { deleted: 1 });
        renderSettingsBudgets();
      }
    });

    fragment.appendChild(itemDiv);
  });
  listEl.appendChild(fragment);
}

async function setCategoryBudget() {
  const select = document.getElementById('settings-budget-select');
  const limitInput = document.getElementById('settings-budget-input');
  
  const category = select.value;
  const limit = Number(limitInput.value);

  if (!category) {
    alert('pls select an expense category first');
    return;
  }

  if (!limit || limit <= 0) {
    alert('pls enter a limit amount greater than ₹0');
    return;
  }

  try {
    const existing = await db.budgets.where('category').equals(category).first();
    if (existing) {
      await db.budgets.update(existing.id, { limit: limit, deleted: 0 });
    } else {
      await db.budgets.add({
        id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
        category: category,
        limit: limit,
        deleted: 0
      });
    }
    limitInput.value = '';
    renderSettingsBudgets();
  } catch (err) {
    handleStorageError(err, "Set Category Budget");
  }
}

// ----------------------------------------------------
// 8. JSON Data Backup, Safety Auto-Export, & Restore
// ----------------------------------------------------
async function exportDataToJSON() {
  const prefixInput = document.getElementById('settings-backup-prefix');
  const filePrefix = prefixInput.value.trim() || 'hamster_backup';

  const transactions = await db.transactions.toArray();
  const categories = await db.categories.toArray();
  const budgets = await db.budgets.toArray();

  const payload = {
    app: 'hamster',
    version: 2, // Upgraded backup schema version to reflect string UUID keys
    exportedAt: new Date().toISOString(),
    transactions: transactions,
    categories: categories,
    budgets: budgets
  };

  const dataStr = JSON.stringify(payload, null, 2);
  // Fix download issues on Android: Use Blob URL instead of size-restricted Data URI 
  const blob = new Blob([dataStr], { type: 'application/json;charset=utf-8' });
  const dataUri = URL.createObjectURL(blob);

  const today = new Date().toISOString().split('T')[0];
  const filename = `${filePrefix}_${today}.json`;

  const link = document.createElement('a');
  link.setAttribute('href', dataUri);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  
  setTimeout(() => URL.revokeObjectURL(dataUri), 150); 
}

function triggerImportFileSelector() {
  document.getElementById('import-file-selector').click();
}

// Validate & Self-Heal Legacy imports (reinforced with null-safety)
function normalizeAndValidateBackup(data) {
  if (!data || typeof data !== 'object') return null;
  if (data.app !== 'hamster') return null;
  if (!Array.isArray(data.transactions) || !Array.isArray(data.categories) || !Array.isArray(data.budgets)) return null;

  // Normalize Categories
  const normalizedCats = [];
  for (const c of data.categories) {
    if (!c || typeof c !== 'object') continue;
    const name = String(c.name || '').trim();
    const type = String(c.type || 'expense').trim();
    if (!name) continue;
    normalizedCats.push({
      id: c.id || (crypto.randomUUID ? crypto.randomUUID() : generateUUID()),
      name: name,
      type: type,
      deleted: c.deleted !== undefined ? Number(c.deleted) : 0,
      createdAt: c.createdAt || Date.now(),
      updatedAt: c.updatedAt || Date.now()
    });
  }

  // Normalize Budgets
  const normalizedBudgets = [];
  for (const b of data.budgets) {
    if (!b || typeof b !== 'object') continue;
    const category = String(b.category || '').trim();
    const limit = Math.round(Number(b.limit || 0));
    if (!category || limit <= 0) continue;
    normalizedBudgets.push({
      id: b.id || (crypto.randomUUID ? crypto.randomUUID() : generateUUID()),
      category: category,
      limit: limit,
      deleted: b.deleted !== undefined ? Number(b.deleted) : 0,
      createdAt: b.createdAt || Date.now(),
      updatedAt: b.updatedAt || Date.now()
    });
  }

  // Normalize Transactions
  const normalizedTx = [];
  for (const tx of data.transactions) {
    if (!tx || typeof tx !== 'object') continue;
    const category = String(tx.category || '').trim();
    const amount = Math.round(Number(tx.amount || 0));
    const type = String(tx.type || 'expense').trim();
    const date = String(tx.date || '').trim();
    if (!category || amount <= 0 || !date) continue;

    const dateParts = date.split('-');
    if (dateParts.length !== 3) continue;

    // Recalculate compound index helper yearMonth on the fly if missing
    const yearMonth = tx.yearMonth || `${dateParts[0]}-${dateParts[1].padStart(2, '0')}`;

    normalizedTx.push({
      id: tx.id || (crypto.randomUUID ? crypto.randomUUID() : generateUUID()),
      category: category,
      amount: amount,
      type: type,
      date: date,
      yearMonth: yearMonth,
      note: String(tx.note || category).trim(),
      deleted: tx.deleted !== undefined ? Number(tx.deleted) : 0,
      createdAt: tx.createdAt || Date.now(),
      updatedAt: tx.updatedAt || Date.now()
    });
  }

  return {
    transactions: normalizedTx,
    categories: normalizedCats,
    budgets: normalizedBudgets
  };
}

async function handleImportFile(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      const normalized = normalizeAndValidateBackup(parsed);
      
      if (!normalized) {
        alert('🚨 Invalid backup file! structure is corrupt.');
        return;
      }

      const overwrite = confirm('Importing backup will OVERWRITE your current local transactions, categories, and budgets. Do you want to proceed?');
      if (!overwrite) return;

      // Re-seed defaults if the backup had empty categories list
      if (normalized.categories.length === 0) {
        normalized.categories = DEFAULT_CATEGORIES.map(c => ({
          id: crypto.randomUUID ? crypto.randomUUID() : generateUUID(),
          name: c.name,
          type: c.type,
          deleted: 0,
          createdAt: Date.now(),
          updatedAt: Date.now()
        }));
      }

      await db.transaction('rw', [db.transactions, db.categories, db.budgets], async () => {
        await db.transactions.clear();
        await db.categories.clear();
        await db.budgets.clear();

        await db.transactions.bulkAdd(normalized.transactions);
        await db.categories.bulkAdd(normalized.categories);
        await db.budgets.bulkAdd(normalized.budgets);
      });

      alert('🎉 Data restored successfully from backup!');
      switchTab(state.currentTab);
    } catch (err) {
      alert('🚨 Fail to import backup: ' + err.message);
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

// Safety clear: auto-export Blob download. Removed vulnerable localStorage triggers
async function safetyPreWipeClear() {
  if (confirm('🚨 Warning: This will clear all transactions, budgets, and categories. App will seed default categories and auto-download a copy of your backup first. Continue?')) {
    try {
      // 1. Force instant export backup first!
      await exportDataToJSON();
      
      // 2. Wipe database
      await db.transaction('rw', [db.transactions, db.categories, db.budgets], async () => {
        await db.transactions.clear();
        await db.categories.clear();
        await db.budgets.clear();
      });

      // 3. Re-seed default categories
      await seedDefaultCategories();

      alert('🎉 Database wiped. Recovery backup downloaded to your Downloads folder!');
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
  await initDB();
  switchTab('home');

  // Bind Tab Navigation Taps
  document.querySelectorAll('.bottom-nav button').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const tab = e.currentTarget.dataset.tab;
      switchTab(tab);
    });
  });

  // Bind Toggle switches
  document.getElementById('toggle-expense').addEventListener('click', () => {
    state.home.type = 'expense';
    document.getElementById('toggle-income').classList.remove('active');
    document.getElementById('toggle-expense').classList.add('active');
    renderHomeCategories();
  });

  document.getElementById('toggle-income').addEventListener('click', () => {
    state.home.type = 'income';
    document.getElementById('toggle-expense').classList.remove('active');
    document.getElementById('toggle-income').classList.add('active');
    renderHomeCategories();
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

  // Reports month switcher actions
  document.getElementById('reports-prev-month').addEventListener('click', () => changeReportsMonth(-1));
  document.getElementById('reports-next-month').addEventListener('click', () => changeReportsMonth(1));

  // Settings toggles & managers
  document.getElementById('settings-toggle-expense').addEventListener('click', () => {
    state.settings.type = 'expense';
    document.getElementById('settings-toggle-income').classList.remove('active');
    document.getElementById('settings-toggle-expense').classList.add('active');
    renderSettingsCategories();
  });

  document.getElementById('settings-toggle-income').addEventListener('click', () => {
    state.settings.type = 'income';
    document.getElementById('settings-toggle-expense').classList.remove('active');
    document.getElementById('settings-toggle-income').classList.add('active');
    renderSettingsCategories();
  });

  document.getElementById('btn-settings-add-cat').addEventListener('click', addCategory);
  document.getElementById('btn-settings-set-budget').addEventListener('click', setCategoryBudget);

  // Backup events
  document.getElementById('btn-export-data').addEventListener('click', exportDataToJSON);
  document.getElementById('btn-import-data').addEventListener('click', triggerImportFileSelector);
  document.getElementById('import-file-selector').addEventListener('change', handleImportFile);
  document.getElementById('btn-clear-database').addEventListener('click', safetyPreWipeClear);

  // Handle App shortcuts or deep URL parameters (?action=add or ?tab=history)
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('action') === 'add') {
    switchTab('home');
  } else if (urlParams.get('tab') === 'history') {
    switchTab('history');
  }

  // Android Visual Viewport API: Keyboard drawer overlay, cached selectors, rAF throttled resize observer
  if (window.visualViewport) {
    const bottomNav = document.querySelector('.bottom-nav');
    const editDrawer = document.getElementById('edit-drawer');
    
    let resizeTimeout;
    window.visualViewport.addEventListener('resize', () => {
      if (resizeTimeout) {
        cancelAnimationFrame(resizeTimeout);
      }
      resizeTimeout = requestAnimationFrame(() => {
        const isKeyboardOpen = window.visualViewport.height < window.innerHeight * 0.85;
        
        if (bottomNav) {
          bottomNav.style.display = isKeyboardOpen ? 'none' : 'flex';
        }
        
        if (editDrawer && editDrawer.classList.contains('active')) {
          if (isKeyboardOpen) {
            const keyboardHeight = window.innerHeight - window.visualViewport.height;
            editDrawer.style.transform = `translate(-50%, -${keyboardHeight}px)`;
          } else {
            editDrawer.style.transform = '';
          }
        }
      });
    });
  }

  // Desktop PC physical keyboard amount entry hooks
  window.addEventListener('keydown', (e) => {
    if (state.currentTab === 'home') {
      const editDrawer = document.getElementById('edit-drawer');
      const isDrawerOpen = editDrawer && editDrawer.classList.contains('active');
      const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
      
      if (!isDrawerOpen && activeTag !== 'input' && activeTag !== 'select' && activeTag !== 'textarea' && activeTag !== 'button') {
        if (e.key >= '0' && e.key <= '9') {
          handleNumpadPress(e.key);
        } else if (e.key === 'Backspace') {
          handleNumpadPress('⌫');
        } else if (e.key === 'Escape' || e.key === 'c' || e.key === 'C') {
          handleNumpadPress('C');
        } else if (e.key === 'Enter') {
          saveHomeTransaction();
        }
      }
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
      <button id="install-dismiss-btn" style="background:rgba(255,255,255,0.15);color:white;border:none;padding:8px 12px;border-radius:var(--radius-sm);font-family:var(--font-mono);font-weight:bold;font-size:11px;cursor:pointer;">NOT NOW</button>
      <button id="install-btn" style="background:white;color:#1b40d3;border:none;padding:8px 14px;border-radius:var(--radius-sm);font-family:var(--font-mono);font-weight:bold;font-size:12px;cursor:pointer;">INSTALL</button>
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
    <button id="reload-btn" style="background:white;color:#1b40d3;border:none;padding:6px 12px;border-radius:var(--radius-sm);font-family:var(--font-mono);font-weight:bold;font-size:12px;cursor:pointer;">RELOAD</button>
  `;
  document.body.appendChild(banner);
  
  document.getElementById('reload-btn').addEventListener('click', () => {
    if (newWorker) {
      newWorker.postMessage({ action: 'skipWaiting' });
    }
  });
}
