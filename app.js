const roadmap = [
  'Python + Advanced SQL', 'pandas, APIs and ETL/ELT',
  'PySpark and Databricks', 'Azure and Cloud Data Engineering',
  'Airflow, dbt, Docker and Git', 'Portfolio projects and interview preparation'
];
const el = id => document.getElementById(id);
const dateKey = date => [
  date.getFullYear(),
  String(date.getMonth() + 1).padStart(2, '0'),
  String(date.getDate()).padStart(2, '0')
].join('-');
const selected = el('day');
selected.value = dateKey(new Date());
let databaseTasks = [];
let loaded = false;
let saving = false;
el('storage').setAttribute('role', 'status');

const plot = new Chart(el('chart'), { type: 'bar', data: { labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], datasets: [{ label: 'Completion (%)', data: [], backgroundColor: '#33816c', borderRadius: 5 }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { min: 0, max: 100, ticks: { stepSize: 25 } }, x: { grid: { display: false } } } } });

function tasksForDate(date) {
  return databaseTasks.filter(task => task.task_date === date);
}

function isCompleted(task) {
  return task.status.trim().toLowerCase() === 'completed';
}

function receiveTask(
  task,
  started = performance.now(),
  wallStarted = Date.now()
) {
  task.lockReceivedAt = started;
  task.lockWallReceivedAt = wallStarted;

  return task;
}

function remainingSeconds(task) {
  const elapsed = Math.max(
    performance.now() - task.lockReceivedAt,
    Date.now() - task.lockWallReceivedAt,
    0
  ) / 1000;

  return Math.max(0, task.lock_remaining_seconds - elapsed);
}

function isLocked(task) {
  return isCompleted(task) &&
    (task.locked || remainingSeconds(task) <= 0);
}

function isPastPending(task) {
  const indiaTime = new Date(
    Date.now() + 330 * 60 * 1000
  );

  const today = indiaTime.toISOString().slice(0, 10);

  return task.task_date < today && !isCompleted(task);
}

function updateLockDisplay(task) {
  const box = el('task-' + task.id);
  const time = el('time-' + task.id);

  if (!box || !time) return;

  const locked = isLocked(task);
  const pastPending = isPastPending(task);
  box.disabled = saving || locked || pastPending;

  let status = task.status;

  if (pastPending) {
    status += ' · Past date, completion closed';
  } else if (locked) {
    status += ' · Locked';
  } else if (isCompleted(task)) {
    const seconds = Math.ceil(remainingSeconds(task));
    const minutes = Math.floor(seconds / 60);
    const leftover = String(seconds % 60).padStart(2, '0');

    status += ` · Undo available ${minutes}:${leftover}`;
  }

  time.textContent = `${task.planned_minutes} min · ${status}`;
}

function updateVisibleLocks() {
  if (loaded) {
    tasksForDate(selected.value).forEach(updateLockDisplay);
  }
}

setInterval(updateVisibleLocks, 1000);
document.addEventListener('visibilitychange', updateVisibleLocks);

function completedTasks(tasks) {
  return tasks.filter(isCompleted);
}

function render() {
  if (!loaded || !selected.value) return;
  const day = new Date(selected.value + 'T12:00:00');
  const tasks = tasksForDate(selected.value);
  const completed = completedTasks(tasks);
  const minutes = completed.reduce((sum, task) => sum + task.planned_minutes, 0);
  const planned = tasks.reduce((sum, task) => sum + task.planned_minutes, 0);
  el('tasks').replaceChildren();

  if (day.getDay() === 0) {
    el('summary').textContent = 'Sunday rest · No tasks due';
  } else if (tasks.length === 0) {
    el('summary').textContent = 'No saved tasks for this date. Select a date with MySQL records.';
  } else {
    const percent = Math.round(completed.length / tasks.length * 100);
    el('summary').textContent = `${completed.length}/${tasks.length} tasks · ${percent}% complete · ${minutes}/${planned} planned minutes`;
    tasks.forEach(task => {
      const row = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = isCompleted(task);
      box.id = 'task-' + task.id;
      box.disabled = saving;
      box.onchange = () => saveTask(task, box.checked);
      row.classList.toggle('task-completed', isCompleted(task));
      const time = document.createElement('small');
      time.id = 'time-' + task.id;
      row.append(box, task.task_name, time);
      el('tasks').append(row);
      updateLockDisplay(task);
    });
  }

  day.setDate(day.getDate() - (day.getDay() + 6) % 7);
  const monday = dateKey(day);
  const scores = [];
  for (let i = 0; i < 6; i++) {
    // Each study day has a target of five tasks. Missing dates count as zero.
    const done = completedTasks(tasksForDate(dateKey(day))).length;
    scores.push(Math.min(done / 5 * 100, 100));
    day.setDate(day.getDate() + 1);
  }
  const weekly = Math.round(scores.reduce((sum, score) => sum + score, 0) / 6);
  const sunday = dateKey(day);

  const weekTasks = databaseTasks.filter(task =>
    task.task_date >= monday && task.task_date < sunday
  );

  const weekCompleted = completedTasks(weekTasks);

  const weekMinutes = weekCompleted.reduce(
    (total, task) => total + task.planned_minutes,
    0
  );

  el('weekly-totals').textContent =
    `${weekCompleted.length}/30 tasks completed · ${weekMinutes} planned minutes completed`;

  const activities = [
    'English practice',
    'Technical concept',
    'Hands-on coding',
    'Mini-project',
    'Revision'
  ];

  const activityList = el('activity-progress');
  activityList.replaceChildren();

  for (const activity of activities) {
    const completed = weekTasks.filter(task =>
      task.task_name.trim().toLowerCase() === activity.toLowerCase() &&
      isCompleted(task)
    );

    const item = document.createElement('li');

    item.textContent =
      `${activity}: ${completed.length}/6 days completed`;

    activityList.append(item);
  }


  let weeklyStatus;
  let weeklyCategory;

  if (weekly >= 80) {
    weeklyStatus = 'On Track';
    weeklyCategory = 'good';
  } else if (weekly >= 60) {
    weeklyStatus = 'Review consistency';
    weeklyCategory = 'review';
  } else {
    weeklyStatus = 'Below target';
    weeklyCategory = 'low';
  }
  el('week').dataset.status = weeklyCategory;

  const reviewDate = new Date(monday + 'T12:00:00');
  reviewDate.setDate(reviewDate.getDate() + 5);

  const saturday = dateKey(reviewDate);

  const todayIST = new Date(
    Date.now() + 330 * 60 * 1000
  ).toISOString().slice(0, 10);

  let advice;

  if (todayIST < monday) {
    advice = 'This study week has not started yet.';
  } else if (todayIST < saturday) {
    advice = 'Week in progress. Continue your daily plan; review on Saturday.';
  } else {
    if (weekly >= 80) {
      advice = 'Maintain your routine and review what you learned.';
    } else if (weekly >= 60) {
      advice = 'Review missed activities and choose a consistent study time.';
    } else {
      advice = 'Identify what blocked your study and consider smaller task scopes.';
    }

    const prefix = todayIST === saturday
      ? 'Saturday review, progress so far: '
      : 'Weekly review: ';

    advice = prefix + advice;
  }

  el('weekly-advice').textContent = advice;

  const selectedMonth = selected.value.slice(0, 7);

  const monthTasks = databaseTasks.filter(task =>
    task.task_date.startsWith(selectedMonth) &&
    new Date(task.task_date + 'T12:00:00').getDay() !== 0
  );

  const monthCompleted = completedTasks(monthTasks);

  const monthMinutes = monthCompleted.reduce(
    (total, task) => total + task.planned_minutes,
    0
  );

  el('monthly-summary').textContent =
    `${selectedMonth} · ${monthCompleted.length} tasks completed · ${monthMinutes} planned minutes completed`;


  el('week').textContent = `${weekly}% of the six-day target · ${weeklyStatus} · Week of ${monday}`;
  el('details').textContent = scores.map((score, index) => `${plot.data.labels[index]} ${score}%`).join(' · ');
  plot.data.datasets[0].data = scores;
  plot.update();
}

async function saveTask(task, checked) {
  if (saving) return;
  if (checked && isPastPending(task)) {
    el('storage').textContent =
      'Past-date tasks cannot be marked completed.';

    render();
    return;
  }
  if (!checked && isLocked(task)) {
    render();
    return;
  }
  saving = true;
  selected.disabled = true;
  const status = checked ? 'Completed' : 'Pending';
  el('storage').textContent = 'Saving…';
  render();

  try {
    const started = performance.now();
    const wallStarted = Date.now();
    const response = await apiFetch('/api/tasks/' + task.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('Restart Flask with the updated server.py.');
    }
    const result = await response.json();
    if (response.status === 409 && result.task?.id === task.id) {
      Object.assign(
        task,
        receiveTask(result.task, started, wallStarted)
      );

      el('storage').textContent = result.error;
      return;
    }
    if (!response.ok) throw new Error(result.error || 'Save failed');
    if (result.task?.id !== task.id || result.task?.status !== status) {
      throw new Error('Unexpected save response');
    }
    // Update scores only after the server confirms the database commit.
    Object.assign(
      task,
      receiveTask(result.task, started, wallStarted)
    );
    el('storage').textContent = 'Saved to MySQL · ' + task.task_name;
  } catch (error) {
    el('storage').textContent = error.message + ' · Save could not be confirmed. Refresh to check MySQL.';
  } finally {
    saving = false;
    selected.disabled = false;
    render();
    document.getElementById('task-' + task.id)?.focus();
  }
}

async function loadTasks() {
  if (!selected.value || saving) return;
  selected.disabled = true;
  loaded = false;
  el('tasks').replaceChildren();
  el('storage').textContent = '';
  el('details').textContent = '';
  el('weekly-totals').textContent = '';
  el('activity-progress').replaceChildren();
  el('weekly-advice').textContent = '';
  plot.data.datasets[0].data = [];
  plot.update();
  el('summary').textContent = 'Loading tasks from MySQL…';
  el('week').textContent = 'Loading progress…';
  try {
    // Prepare only the selected date, then read the saved history.
    const preparation = await apiFetch('/api/tasks/ensure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: selected.value }),
      signal: AbortSignal.timeout(15000)
    });
    if (preparation.status === 404 || preparation.status === 405) {
      throw new Error('Replace server.py and restart Flask on port 5000.');
    }
    if (!preparation.ok) throw new Error('MySQL could not prepare daily tasks.');
    const response = await apiFetch('/api/tasks', {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error('The server could not load tasks.');
    const started = performance.now();
    const wallStarted = Date.now();
    const tasks = await response.json();
    if (!Array.isArray(tasks)) throw new Error('Expected a list of tasks.');
    const valid = tasks.every(task =>
      Number.isInteger(task.id) && task.id > 0 &&
      typeof task.task_date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(task.task_date) &&
      typeof task.task_name === 'string' &&
      Number.isInteger(task.planned_minutes) && task.planned_minutes >= 0 &&
      typeof task.status === 'string' &&
      typeof task.locked === 'boolean' &&
      Number.isFinite(task.lock_remaining_seconds) &&
      task.lock_remaining_seconds >= 0
    );
    if (!valid) throw new Error('Task fields do not match the database schema.');
    databaseTasks = tasks.map(task =>
      receiveTask(task, started, wallStarted)
    );
    loaded = true;
    el('storage').textContent = 'Connected to MySQL · Changes save automatically';
    render();
  } catch (error) {
    el('summary').textContent = 'Tasks could not be loaded.';
    el('week').textContent = 'Progress unavailable';
    el('storage').textContent = `${error.message} Check Flask and refresh to retry.`;
  } finally {
    selected.disabled = false;
  }
}

roadmap.forEach(topic => { const item = document.createElement('li'); item.textContent = topic; el('months').append(item); });
selected.onchange = loadTasks;
document.querySelectorAll('#games button').forEach(button => button.onclick = () => {
  el('answer').textContent = button.textContent === 'HAVING' ? 'Correct. HAVING filters groups after aggregation.' : 'Try again. WHERE filters rows before grouping.';
});
function showTab() {
  const panels = [...document.querySelectorAll('main > [id]')];
  const active = panels.find(panel => '#' + panel.id === location.hash) || el('overview');
  panels.forEach(panel => { panel.hidden = panel !== active; });
  document.querySelectorAll('nav a').forEach(link => {
    if (link.hash === '#' + active.id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (active.id === 'analytics') plot.resize();
}
window.addEventListener('hashchange', showTab);
showTab();
loadTasks();


async function prepareLogout() {
  const button = document.getElementById("logout-button");
  const tokenInput = document.getElementById("logout-token");
  const message = document.getElementById("logout-message");

  if (!button || !tokenInput || !message) return;

  try {
    const response = await apiFetch("/api/csrf");

    if (response.status === 401) {
      window.location.assign("/login");
      return;
    }

    if (!response.ok) {
      throw new Error("Unable to load security token");
    }

    const data = await response.json();

    if (!data.csrf_token) {
      throw new Error("Missing security token");
    }

    tokenInput.value = data.csrf_token;
    button.disabled = false;
  } catch (error) {
    message.textContent = "Logout unavailable. Refresh and try again.";
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", prepareLogout);
} else {
  prepareLogout();
}

async function apiFetch(url, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers);

  const changesData = !["GET", "HEAD", "OPTIONS"].includes(method);

  if (changesData) {
    const tokenResponse = await fetch("/api/csrf");

    if (tokenResponse.status === 401) {
      window.location.assign("/login");
      throw new Error("Please log in again.");
    }

    if (!tokenResponse.ok) {
      throw new Error("Unable to load security token.");
    }

    const data = await tokenResponse.json();

    if (!data.csrf_token) {
      throw new Error("Missing security token.");
    }

    headers.set("X-CSRF-Token", data.csrf_token);
  }

  const response = await fetch(url, {
    ...options,
    headers: headers,
  });

  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("Please log in again.");
  }

  return response;
}

// This date has a sample plan for testing the interface.


const studyDateInput = document.getElementById("study-date");
const studyCards = document.getElementById("study-detail-cards");
const studyMessage = document.getElementById("study-details-message");
const studyPlanSummary = document.querySelector(
  "#study-details .study-plan-summary"
);


async function renderStudyDetails() {
  const selectedDate = studyDateInput.value;

  studyCards.hidden = true;
  studyPlanSummary.hidden = true;
  studyMessage.hidden = false;
  studyMessage.textContent = "Loading study details...";

  if (!selectedDate) {
    studyMessage.textContent = "Please select a date.";
    return;
  }

  try {
    const response = await fetch(
      `/api/study-details?date=${selectedDate}`
    );

    if (!response.ok) {
      throw new Error("API request failed");
    }

    const data = await response.json();

    if (studyDateInput.value !== selectedDate) return;

    if (data.is_rest_day) {
      studyMessage.textContent = "Sunday - Rest Day";
      return;
    }

    if (!data.activities.length) {
      studyMessage.textContent =
        "Study plan not available for this date.";
      return;
    }

    studyCards.replaceChildren();

    for (const activity of data.activities) {
      const card = document.createElement("div");
      card.className = "study-card";

      const content = document.createElement("div");
      content.className = "study-card-content";

      const task = document.createElement("h3");
      task.textContent = activity.task_name;

      const topic = document.createElement("h4");
      topic.textContent = activity.topic;

      const instructions = document.createElement("p");
      instructions.textContent = activity.instructions;

      const duration = document.createElement("span");
      duration.className = "study-duration";
      duration.textContent =
        `${activity.planned_minutes} min`;

      task.className = "study-task-name";
      content.append(topic, instructions);

      if (/^https?:\/\//i.test(activity.resource_url || "")) {
        const link = document.createElement("a");
        link.href = activity.resource_url;
        link.className = "study-resource-link";
        link.textContent =
          activity.resource_title || "Learning resource";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        content.appendChild(link);
      }

      card.append(task, content, duration);
      studyCards.appendChild(card);
    }

    const totalMinutes = data.activities.reduce(
      (total, activity) =>
        total + activity.planned_minutes, 0
    );

    studyPlanSummary.textContent =
      `${data.activities.length} activities | ` +
      `${totalMinutes} planned minutes`;

    studyMessage.hidden = true;
    studyCards.hidden = false;
    studyPlanSummary.hidden = false;

  } catch (error) {
    if (studyDateInput.value !== selectedDate) return;

    console.error(error);
    studyMessage.textContent =
      "Unable to load study details.";
  }
}
studyDateInput.addEventListener("change", () => {
  renderStudyDetails();
});


/* =====================================
   MY WORKSPACE - FOLDER NAVIGATION
===================================== */

const workspaceFolders = [
  {
    id: "sheets",
    name: "Google Sheets",
    icon: "▦",
    description: "Google Sheets resources and projects.",
    files: [
      { name: "Purchase Orders", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/13s8NTK3aUSDTdL-Jn1vFDyTb2D16Tg52keC0vmTLY7U/edit?gid=0#gid=0" },
      { name: "MIS Reports", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
      { name: "Sales FMS", type: "Google Sheet", icon: "📊", url: "" },
    ]
  },
  {
    id: "powerbi",
    name: "Power BI",
    icon: "📈",
    description: "Power BI dashboards and reports.",
    files: [
      { name: "Sales Dashboard", type: "Power BI", icon: "📈", url: "" },
      { name: "Business Reports", type: "Power BI", icon: "📈", url: "" }
    ]
  },
  {
    id: "automation",
    name: "Automation",
    icon: "⚙",
    description: "Automation scripts and workflows.",
    files: [
      { name: "Email Automation", type: "Script", icon: "📄", url: "" },
      { name: "BG Automation", type: "Script", icon: "📄", url: "" },
      { name: "Material Dispatch", type: "Script", icon: "📄", url: "" },
      { name: "Inventory Automation", type: "Script", icon: "📄", url: "" },
      { name: "POD Reminder", type: "Script", icon: "📄", url: "" }
    ]
  },
  {
    id: "projects",
    name: "Data Projects",
    icon: "▤",
    description: "Your data engineering projects.",
    files: [
      { name: "Python Projects", type: "Project", icon: "🐍", url: "" },
      { name: "SQL Projects", type: "Project", icon: "🗄️", url: "" },
      { name: "Cloud Projects", type: "Project", icon: "🗄️", url: "" },
      { name: "Database Projects", type: "Project", icon: "🗄️", url: "" },
      { name: "Backend Development", type: "Project", icon: "🗄️", url: "" }
    ]
  },
  {
    id: "reports",
    name: "Reports",
    icon: "▤",
    description: "Saved reports and documentation.",
    files: [
      { name: "Weekly MIS Report", type: "PDF", icon: "📕", url: "" },
      { name: "Monthly MIS Report", type: "PDF", icon: "📕", url: "" },
      { name: "Audit Report", type: "PDF", icon: "📕", url: "" },
      { name: "Site Report", type: "PDF", icon: "📕", url: "" },
      { name: "CA Certificate", type: "PDF", icon: "📕", url: "" },
      { name: "BG Report", type: "PDF", icon: "📕", url: "" },
      { name: "Other Company Certificates", type: "PDF", icon: "📕", url: "" },
      { name: "Performance Report", type: "PDF", icon: "📕", url: "" }
    ]
  },
  {
    id: "others",
    name: "Others",
    icon: "▱",
    description: "Other learning resources.",
    files: [
      { name: "Learning Hub", type: "Document", icon: "📝", url: "" },
      { name: "Issue Query", type: "Document", icon: "📝", url: "" },
      { name: "Help Ticket", type: "Links", icon: "🔗", url: "" }
    ]
  }
];

const folderGrid = document.getElementById("folderGrid");
const folderView = document.getElementById("folderView");
const folderContents = document.getElementById("folderContents");
const fileList = document.getElementById("fileList");
const searchInput = document.getElementById("resourceSearch");

let activeFolder = null;


// Render All Folders
function renderFolders() {

  const search = searchInput.value.toLowerCase();

  const filteredFolders = workspaceFolders.filter(folder =>
    folder.name.toLowerCase().includes(search)
  );

  folderGrid.innerHTML = "";

  if (!filteredFolders.length) {
    folderGrid.innerHTML =
      '<p class="empty-message">No folders found.</p>';
    return;
  }

  filteredFolders.forEach(folder => {

    const card = document.createElement("button");

    card.type = "button";
    card.className = "folder-card";

    card.innerHTML = `
            <span class="folder-icon">${folder.icon}</span>
            <h4>${folder.name}</h4>
            <p>${folder.files.length} files</p>
        `;

    card.addEventListener("click", () => {
      openFolder(folder.id);
    });

    folderGrid.appendChild(card);
  });
}


// Open Selected Folder
function openFolder(folderId) {

  activeFolder = workspaceFolders.find(
    folder => folder.id === folderId
  );

  if (!activeFolder) return;

  folderView.hidden = true;
  folderContents.hidden = false;

  document.getElementById("currentFolderName").textContent =
    activeFolder.name;

  document.getElementById("currentFolderDescription").textContent =
    activeFolder.description;

  searchInput.placeholder = "Search files...";

  searchInput.value = "";

  renderFiles();
}


// Render Files Inside Folder
function renderFiles() {

  const search = searchInput.value.toLowerCase();

  const filteredFiles = activeFolder.files.filter(file =>
    file.name.toLowerCase().includes(search)
  );

  fileList.innerHTML = "";

  if (!filteredFiles.length) {
    fileList.innerHTML =
      '<p class="empty-message">No files found.</p>';
    return;
  }

  filteredFiles.forEach(file => {

    const item = document.createElement(
      file.url ? "a" : "div"
    );

    item.className = "resource-file";

    if (file.url) {
      item.href = file.url;
      item.target = "_blank";
      item.rel = "noopener noreferrer";
    }

    const icon = document.createElement("span");
    icon.className = "file-icon";
    icon.textContent = file.icon;

    const info = document.createElement("div");
    info.className = "file-info";

    const name = document.createElement("h4");
    name.textContent = file.name;

    const type = document.createElement("p");
    type.textContent = file.type;

    info.append(name, type);
    item.append(icon, info);

    fileList.appendChild(item);
  });
}


// Back to All Folders
document.getElementById("backToFolders")
  .addEventListener("click", () => {

    activeFolder = null;

    folderContents.hidden = true;
    folderView.hidden = false;

    searchInput.placeholder = "⌕  Search folders...";
    searchInput.value = "";

    renderFolders();
  });


// Search Folders and Files
searchInput.addEventListener("input", () => {

  if (activeFolder) {
    renderFiles();
  } else {
    renderFolders();
  }

});


// Initial Load
if (folderGrid && folderView && folderContents && fileList && searchInput) {
  renderFolders();
}
