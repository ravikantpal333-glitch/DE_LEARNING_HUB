const roadmap = [
  {
    title: 'Python + Advanced SQL',
    description: 'Strengthen Python fundamentals, query design, joins and window functions.',
    focus: 'Python · SQL'
  },
  {
    title: 'pandas, APIs and ETL/ELT',
    description: 'Transform tabular data and build reliable API-driven data pipelines.',
    focus: 'Data pipelines'
  },
  {
    title: 'PySpark and Databricks',
    description: 'Work with distributed data and production-style lakehouse workflows.',
    focus: 'Big data'
  },
  {
    title: 'Azure and Cloud Data Engineering',
    description: 'Learn cloud storage, orchestration and managed data services.',
    focus: 'Cloud'
  },
  {
    title: 'Airflow, dbt, Docker and Git',
    description: 'Orchestrate, test, package and version-control data projects.',
    focus: 'Engineering tools'
  },
  {
    title: 'Portfolio projects and interviews',
    description: 'Present end-to-end projects and prepare to explain design decisions.',
    focus: 'Career ready'
  }
];
const quizQuestionCount = 5;
const el = id => document.getElementById(id);
const dateKey = date => [
  date.getFullYear(),
  String(date.getMonth() + 1).padStart(2, '0'),
  String(date.getDate()).padStart(2, '0')
].join('-');
const indiaToday = () =>
  new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
const selected = el('day');
selected.value = dateKey(new Date());
let databaseTasks = [];
let loaded = false;
let saving = false;
let currentRole = null;
let currentUsername = 'guest';
let publicVisibility = null;
let quizDate = indiaToday();
let quizLevel = 'Easy';
let quizRunId = null;
let quizQuestions = [];
let quizAttempts = new Map();
let quizSelections = new Map();
let quizIndex = 0;
let quizSelectedIndex = null;
let quizLoading = false;
let quizSaving = false;
let quizError = '';
let quizDetailsVisible = false;
let quizRequestNumber = 0;
el('storage').setAttribute('role', 'status');

const publicTabs = [
  { id: 'overview', label: 'Overview' },
  { id: 'planner', label: 'Study planner' },
  { id: 'study-details', label: 'Study Details' },
  { id: 'analytics', label: 'Performance' },
  { id: 'roadmap', label: 'Learning material' },
  { id: 'games', label: 'Skill games' },
  { id: 'focus', label: 'Focus guard' },
  { id: 'news', label: 'AI intelligence' },
  { id: 'jobs', label: 'Career tracker' },
  { id: 'portfolio', label: 'Portfolio demo' }
];
const publicData = [
  {
    id: 'resource-explorer',
    label: 'My Workspace / Personal Library in Portfolio Demo'
  }
];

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

function isFutureDate(task) {
  return task.task_date > indiaToday();
}

function isPastPending(task) {
  return task.task_date < indiaToday() && !isCompleted(task);
}

function updateLockDisplay(task) {
  const box = el('task-' + task.id);
  const time = el('time-' + task.id);

  if (!box || !time) return;

  const locked = isLocked(task);
  const futureDate = isFutureDate(task);
  const pastPending = isPastPending(task);
  box.disabled = currentRole === 'public' || saving || locked ||
    pastPending || futureDate;

  let status = task.status;

  if (futureDate) {
    status += ' · Future date, locked until scheduled';
  } else if (pastPending) {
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
      box.disabled = currentRole === 'public' || saving || isFutureDate(task);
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
  if (isFutureDate(task)) {
    el('storage').textContent =
      'Future-date tasks are locked until their scheduled date.';

    render();
    return;
  }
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
    if (currentRole === 'private') {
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
    }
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
    el('storage').textContent = currentRole === 'public'
      ? 'Connected to MySQL · Public account is read-only'
      : 'Connected to MySQL · Changes save automatically';
    render();
  } catch (error) {
    el('summary').textContent = 'Tasks could not be loaded.';
    el('week').textContent = 'Progress unavailable';
    el('storage').textContent = `${error.message} Check Flask and refresh to retry.`;
  } finally {
    selected.disabled = false;
  }
}

function renderRoadmap() {
  const container = el('months');
  container.replaceChildren();

  roadmap.forEach((stage, index) => {
    const row = document.createElement('article');
    row.className = 'learning-row';

    const number = document.createElement('span');
    number.className = 'learning-row-number';
    number.textContent = String(index + 1).padStart(2, '0');

    const content = document.createElement('div');
    content.className = 'learning-row-content';
    const title = document.createElement('h3');
    title.textContent = stage.title;
    const description = document.createElement('p');
    description.textContent = stage.description;
    content.append(title, description);

    const focus = document.createElement('span');
    focus.className = 'learning-row-focus';
    focus.textContent = stage.focus;

    row.append(number, content, focus);
    container.append(row);
  });
}

function validQuizQuestion(question) {
  return question && typeof question.question_id === 'string' &&
    typeof question.topic === 'string' &&
    typeof question.prompt === 'string' &&
    Array.isArray(question.options) && question.options.length === 4 &&
    question.options.every(option => typeof option === 'string');
}

function renderQuiz() {
  const options = el('quiz-options');
  const feedback = el('quiz-feedback');
  const status = el('quiz-status');
  const previousButton = el('quiz-previous');
  const nextButton = el('quiz-next');
  const submitButton = el('quiz-submit');
  const playAgainButton = el('quiz-play-again');
  const correctCount = [...quizAttempts.values()]
    .filter(attempt => attempt.is_correct).length;
  const attemptedCount = quizAttempts.size;
  const allQuestionsAttempted = quizQuestions.length > 0 &&
    quizQuestions.every(question => quizAttempts.has(question.question_id));
  const showingResult = quizQuestions.length > 0 &&
    quizIndex >= quizQuestions.length && allQuestionsAttempted;
  const progressBar = document.querySelector('.quiz-progress-track');

  el('quiz-today').textContent = quizDate
    ? new Date(`${quizDate}T00:00:00Z`).toLocaleDateString('en-IN', {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    })
    : 'Today';
  el('quiz-score').textContent = `Score ${correctCount} / ${quizQuestionCount}`;
  el('quiz-counter').textContent = quizQuestions.length
    ? `Question ${Math.min(quizIndex + 1, quizQuestionCount)} of ${quizQuestionCount}`
    : `Question 0 of ${quizQuestionCount}`;
  el('quiz-progress-fill').style.width =
    `${Math.round(attemptedCount / quizQuestionCount * 100)}%`;
  progressBar.setAttribute('aria-valuenow', String(attemptedCount));

  document.querySelectorAll('[data-quiz-level]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.quizLevel === quizLevel));
    button.disabled = quizLoading;
  });

  status.className = quizError ? 'quiz-status is-error' : 'quiz-status';
  status.textContent = quizError || (
    quizLoading
      ? 'Loading your saved questions or generating a new challenge…'
      : showingResult
        ? 'This play is complete. Start another play to get fresh questions.'
        : quizQuestions.length
          ? 'Choose an answer, then submit it. Your score is saved for this play.'
          : 'Open Daily Practice to load a question set.'
  );

  options.replaceChildren();
  feedback.className = 'quiz-feedback';
  feedback.textContent = '';
  previousButton.hidden = true;
  nextButton.hidden = true;
  submitButton.hidden = true;
  playAgainButton.hidden = true;
  previousButton.disabled = quizLoading || quizSaving;
  nextButton.disabled = quizLoading || quizSaving;
  submitButton.disabled = quizLoading || quizSaving || quizSelectedIndex === null;
  playAgainButton.disabled = quizLoading || quizSaving;
  el('quiz-details-button').hidden = true;
  el('quiz-detailed-explanation').hidden = true;
  el('quiz-detailed-explanation').textContent = '';

  if (quizLoading || !quizQuestions.length) {
    el('quiz-topic').textContent = 'Python + SQL';
    el('quiz-difficulty-label').textContent = quizLevel;
    el('quiz-prompt').textContent = quizError
      ? 'The practice set is not available yet.'
      : 'Your questions will appear here.';
    return;
  }

  if (showingResult) {
    el('quiz-counter').textContent = 'Play complete';
    el('quiz-topic').textContent = 'Your result';
    el('quiz-difficulty-label').textContent = quizLevel;
    el('quiz-prompt').textContent =
      `You scored ${correctCount} out of ${quizQuestionCount}.`;
    feedback.className = 'quiz-feedback is-correct';
    feedback.textContent =
      'Your answers and explanations are saved in Attempt History.';
    previousButton.hidden = false;
    playAgainButton.hidden = false;
    return;
  }

  const question = quizQuestions[quizIndex];
  const attempt = quizAttempts.get(question.question_id);
  el('quiz-counter').textContent =
    `Question ${Math.min(quizIndex + 1, quizQuestionCount)} of ${quizQuestionCount}`;
  el('quiz-topic').textContent = question.topic;
  el('quiz-difficulty-label').textContent = quizLevel;
  el('quiz-prompt').textContent = question.prompt;
  const selectedIndex = attempt
    ? attempt.selected_index
    : quizSelectedIndex;

  question.options.forEach((option, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiz-option';
    button.setAttribute('role', 'radio');
    button.setAttribute(
      'aria-checked',
      String(attempt
        ? attempt.selected_index === index
        : selectedIndex === index)
    );
    button.textContent = option;
    button.disabled = Boolean(attempt) || quizSaving;

    if (attempt && index === attempt.correct_index) {
      button.classList.add('is-correct');
    } else if (
      attempt &&
      attempt.selected_index === index &&
      !attempt.is_correct
    ) {
      button.classList.add('is-incorrect');
    }

    button.addEventListener('click', () => selectQuizAnswer(index));
    options.append(button);
  });

  previousButton.hidden = quizIndex === 0;
  previousButton.disabled = quizSaving || quizLoading;
  nextButton.hidden = false;
  nextButton.textContent = quizIndex === quizQuestions.length - 1
    ? 'See results'
    : 'Next';
  nextButton.disabled = quizSaving || quizLoading ||
    (quizIndex === quizQuestions.length - 1 && !allQuestionsAttempted);

  if (quizSaving) {
    feedback.textContent = 'Saving your answer…';
  } else if (attempt) {
    feedback.className = attempt.is_correct
      ? 'quiz-feedback is-correct'
      : 'quiz-feedback is-incorrect';
    feedback.textContent =
      `${attempt.is_correct ? 'Correct.' : 'Not quite.'} ${attempt.explanation}`;
    el('quiz-details-button').hidden = false;
    el('quiz-details-button').textContent = quizDetailsVisible
      ? 'Hide full explanation'
      : 'Show full explanation';
    el('quiz-detailed-explanation').textContent = attempt.detailed_explanation;
    el('quiz-detailed-explanation').hidden = !quizDetailsVisible;
  } else {
    submitButton.hidden = false;
    submitButton.disabled = quizSaving || quizLoading || selectedIndex === null;
    if (quizError) {
      feedback.className = 'quiz-feedback is-incorrect';
      feedback.textContent = quizError;
    } else if (selectedIndex !== null) {
      feedback.textContent = 'Answer selected. Submit it to save your result.';
    }
  }
}

async function loadDailyQuiz(level = quizLevel, newPlay = false) {
  const requestNumber = ++quizRequestNumber;
  quizLevel = level;
  quizQuestions = [];
  quizAttempts = new Map();
  quizSelections = new Map();
  quizRunId = null;
  quizIndex = 0;
  quizSelectedIndex = null;
  quizError = '';
  quizDetailsVisible = false;
  quizLoading = true;
  quizDate = indiaToday();
  renderQuiz();

  try {
    const response = await apiFetch('/api/quiz/daily', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ difficulty: level, new_play: newPlay }),
      signal: AbortSignal.timeout(90000)
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Unable to load the daily quiz.');
    }
    if (
      data.difficulty !== level ||
      typeof data.quiz_date !== 'string' ||
      typeof data.run_id !== 'string' ||
      !Array.isArray(data.questions) ||
      data.questions.length !== quizQuestionCount ||
      !data.questions.every(validQuizQuestion) ||
      !Array.isArray(data.attempts)
    ) {
      throw new Error('The server returned an invalid quiz set.');
    }
    if (requestNumber !== quizRequestNumber) return;

    quizDate = data.quiz_date;
    quizRunId = data.run_id;
    quizQuestions = data.questions;
    quizAttempts = new Map(data.attempts.map(attempt => [
      attempt.question_id,
      attempt
    ]));
    quizIndex = quizQuestions.findIndex(question =>
      !quizAttempts.has(question.question_id)
    );
    if (quizIndex < 0) quizIndex = quizQuestions.length;
    quizSelectedIndex = quizSelections.get(
      quizQuestions[quizIndex]?.question_id
    ) ?? null;
  } catch (error) {
    if (requestNumber !== quizRequestNumber) return;
    quizError = error.message || 'Unable to load the daily quiz.';
  } finally {
    if (requestNumber === quizRequestNumber) {
      quizLoading = false;
      renderQuiz();
    }
  }
}

function selectQuizAnswer(selectedIndex) {
  const question = quizQuestions[quizIndex];
  if (
    !question ||
    quizAttempts.has(question.question_id) ||
    quizSaving ||
    !Number.isInteger(selectedIndex) ||
    selectedIndex < 0 ||
    selectedIndex > 3
  ) {
    return;
  }

  quizSelectedIndex = selectedIndex;
  quizSelections.set(question.question_id, selectedIndex);
  quizError = '';
  renderQuiz();
}

async function submitQuizAnswer(selectedIndex) {
  const question = quizQuestions[quizIndex];
  if (
    !quizRunId ||
    !question ||
    quizAttempts.has(question.question_id) ||
    quizSaving ||
    !Number.isInteger(selectedIndex) ||
    selectedIndex < 0 ||
    selectedIndex > 3
  ) {
    return;
  }

  quizSelectedIndex = selectedIndex;
  quizSaving = true;
  quizError = '';
  renderQuiz();

  try {
    const response = await apiFetch('/api/quiz/attempts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quiz_date: quizDate,
        difficulty: quizLevel,
        run_id: quizRunId,
        question_id: question.question_id,
        selected_index: selectedIndex
      })
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Unable to save this answer.');
    }
    if (!data.attempt || data.attempt.question_id !== question.question_id) {
      throw new Error('The server returned an invalid answer result.');
    }

    quizAttempts.set(question.question_id, data.attempt);
    quizSelectedIndex = null;
    quizDetailsVisible = false;
  } catch (error) {
    quizError = error.message || 'Unable to save this answer.';
  } finally {
    quizSaving = false;
    renderQuiz();
  }
}

function advanceQuiz() {
  if (quizSaving || !quizQuestions.length) return;

  if (quizIndex >= quizQuestions.length) return;
  if (quizIndex === quizQuestions.length - 1) {
    const allQuestionsAttempted = quizQuestions.every(question =>
      quizAttempts.has(question.question_id)
    );
    if (!allQuestionsAttempted) return;
    quizIndex = quizQuestions.length;
  } else {
    quizIndex += 1;
  }
  quizSelectedIndex = quizSelections.get(
    quizQuestions[quizIndex]?.question_id
  ) ?? null;
  quizDetailsVisible = false;
  quizError = '';
  renderQuiz();
  el('quiz-prompt').focus();
}

function goToPreviousQuizQuestion() {
  if (quizSaving || !quizQuestions.length || quizIndex === 0) return;

  quizIndex = Math.min(quizIndex - 1, quizQuestions.length - 1);
  quizSelectedIndex = quizSelections.get(
    quizQuestions[quizIndex]?.question_id
  ) ?? null;
  quizDetailsVisible = false;
  quizError = '';
  renderQuiz();
  el('quiz-prompt').focus();
}

function renderQuizHistory(attempts) {
  const list = el('quiz-history-list');
  list.replaceChildren();
  el('quiz-history-count').textContent =
    `${attempts.length} saved ${attempts.length === 1 ? 'answer' : 'answers'}`;

  if (!attempts.length) {
    const empty = document.createElement('p');
    empty.className = 'quiz-history-empty';
    empty.textContent = 'No quiz answers have been saved yet.';
    list.append(empty);
    return;
  }

  attempts.forEach(attempt => {
    const card = document.createElement('article');
    card.className = 'quiz-history-item';

    const header = document.createElement('div');
    header.className = 'quiz-history-item-header';
    const metadata = document.createElement('span');
    metadata.textContent =
      `${attempt.quiz_date} · ${attempt.difficulty} · ${attempt.topic}`;
    const result = document.createElement('span');
    result.className = `quiz-history-result ${
      attempt.is_correct ? 'is-correct' : 'is-incorrect'
    }`;
    result.textContent = attempt.is_correct ? 'Correct' : 'Incorrect';
    header.append(metadata, result);

    const prompt = document.createElement('h4');
    prompt.textContent = attempt.prompt;
    const selected = document.createElement('p');
    selected.textContent = `Your answer: ${attempt.options[attempt.selected_index]}`;
    const correct = document.createElement('p');
    correct.textContent =
      `Correct answer: ${attempt.options[attempt.correct_index]}`;
    const explanation = document.createElement('p');
    explanation.textContent = attempt.explanation;

    const detail = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Read full explanation';
    const fullExplanation = document.createElement('p');
    fullExplanation.textContent = attempt.detailed_explanation;
    detail.append(summary, fullExplanation);
    card.append(header, prompt, selected, correct, explanation, detail);
    list.append(card);
  });
}

async function loadQuizHistory() {
  const status = el('quiz-history-status');
  status.textContent = 'Loading saved attempts…';

  try {
    const response = await apiFetch('/api/quiz/history?limit=50');
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Unable to load quiz history.');
    }
    if (!Array.isArray(data.attempts)) {
      throw new Error('The server returned invalid quiz history.');
    }
    renderQuizHistory(data.attempts);
    status.textContent = 'Showing your most recent saved answers.';
  } catch (error) {
    status.textContent = error.message || 'Unable to load quiz history.';
  }
}

renderRoadmap();
selected.onchange = loadTasks;
document.querySelectorAll('#games button').forEach(button => button.onclick = () => {
  el('answer').textContent = button.textContent === 'HAVING' ? 'Correct. HAVING filters groups after aggregation.' : 'Try again. WHERE filters rows before grouping.';
});
function showTab() {
  const panels = [...document.querySelectorAll('main > [id]')]
    .filter(panel => panel.id !== 'panel' || currentRole === 'private');
  const visibleTabs = currentRole === 'public' && publicVisibility
    ? new Set(publicVisibility.tabs)
    : null;
  const availablePanels = visibleTabs
    ? panels.filter(panel => visibleTabs.has(panel.id))
    : panels;
  const active = availablePanels.find(
    panel => '#' + panel.id === location.hash
  ) || availablePanels.find(panel => panel.id === 'overview') ||
    availablePanels[0];
  panels.forEach(panel => {
    panel.hidden = panel !== active || Boolean(
      visibleTabs && !visibleTabs.has(panel.id)
    );
  });
  document.querySelectorAll('nav a').forEach(link => {
    if (active && link.hash === '#' + active.id) {
      link.setAttribute('aria-current', 'page');
    }
    else link.removeAttribute('aria-current');
  });
  if (active && location.hash && location.hash !== '#' + active.id &&
      visibleTabs && !visibleTabs.has(location.hash.slice(1))) {
    history.replaceState(null, '', location.pathname + location.search + '#' + active.id);
  }
  if (active && active.id === 'analytics') plot.resize();
}
window.addEventListener('hashchange', showTab);
showTab();


async function configureAccount() {
  const response = await apiFetch('/api/session');
  if (!response.ok) {
    throw new Error('Unable to identify account access.');
  }
  const account = await response.json();
  currentRole = account.role;
  currentUsername = account.username;

  const avatar = document.getElementById('account-avatar');
  const name = document.getElementById('account-name');
  const role = document.getElementById('account-role');
  const overviewName = document.getElementById('overview-name');
  const panelLink = document.getElementById('panel-nav-link');

  if (avatar) {
    avatar.textContent = account.display_name.slice(0, 1).toUpperCase();
  }
  if (name) {
    name.textContent = account.display_name;
  }
  if (role) {
    role.textContent =
      account.role === 'public'
        ? 'Public account · Read-only'
        : 'Private account · Edit access';
  }
  if (overviewName) {
    overviewName.textContent = account.display_name;
  }
  if (panelLink) {
    panelLink.hidden = account.role !== 'private';
  }
}

function renderVisibilityOptions(containerId, options, selected) {
  const container = el(containerId);
  container.replaceChildren();

  options.forEach(option => {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = option.id;
    checkbox.checked = selected.includes(option.id);
    label.append(checkbox, document.createTextNode(option.label));
    container.append(label);
  });
}

function collectVisibilityOptions(containerId) {
  return [...el(containerId).querySelectorAll('input:checked')]
    .map(input => input.value);
}

function updateVisibilityCounts() {
  el('public-tab-summary').textContent =
    `${collectVisibilityOptions('public-tab-options').length} selected`;
  el('public-data-summary').textContent =
    `${collectVisibilityOptions('public-data-options').length} selected`;
}

async function loadPublicVisibility() {
  const response = await apiFetch('/api/public-visibility');
  const result = await response.json();
  if (!response.ok || !result.visibility) {
    throw new Error(result.error || 'Unable to load public view settings.');
  }

  publicVisibility = result.visibility;
  if (currentRole === 'private') {
    renderVisibilityOptions(
      'public-tab-options',
      publicTabs,
      publicVisibility.tabs
    );
    renderVisibilityOptions(
      'public-data-options',
      publicData,
      publicVisibility.data
    );
    updateVisibilityCounts();
  } else {
    const nav = document.querySelector('nav');
    nav.querySelectorAll('a').forEach(link => link.remove());
    publicTabs
      .filter(tab => publicVisibility.tabs.includes(tab.id))
      .forEach(tab => {
        const link = document.createElement('a');
        link.href = '#' + tab.id;
        link.textContent = tab.label;
        nav.append(link);
      });
    el('panel').remove();
    const library = el('resource-explorer');
    if (library) {
      library.hidden = !publicVisibility.data.includes('resource-explorer');
    }
  }
  showTab();
}

async function savePublicVisibility(event) {
  event.preventDefault();
  const message = el('public-visibility-message');
  const saveButton = el('public-visibility-form').querySelector(
    '.visibility-save-button'
  );
  const visibility = {
    tabs: collectVisibilityOptions('public-tab-options'),
    data: collectVisibilityOptions('public-data-options')
  };

  if (visibility.tabs.length === 0) {
    message.textContent = 'Keep at least one public tab visible.';
    return;
  }

  message.textContent = 'Saving…';
  saveButton.disabled = true;
  try {
    const response = await apiFetch('/api/public-visibility', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(visibility)
    });
    const result = await response.json();
    if (!response.ok || !result.visibility) {
      throw new Error(result.error || 'Unable to save public view settings.');
    }
    publicVisibility = result.visibility;
    message.textContent =
      'Saved. The public account will see these changes the next time it opens the dashboard.';
  } catch (error) {
    message.textContent = error.message;
  } finally {
    saveButton.disabled = false;
  }
}

async function initializeDashboard() {
  try {
    await configureAccount();
    await loadPublicVisibility();

    if (currentRole === 'public') {
      if (publicVisibility.tabs.some(tab =>
        tab === 'planner' || tab === 'analytics'
      )) {
        await loadTasks();
      } else {
        el('storage').textContent = 'Public dashboard loaded · Read-only';
      }
    } else {
      await loadTasks();
    }
  } catch (error) {
    el('storage').textContent = error.message;
    if (currentRole === 'public') {
      document.querySelectorAll('main > [id]').forEach(panel => {
        panel.hidden = true;
      });
      document.querySelectorAll('nav a').forEach(link => link.remove());
      const errorMessage = document.getElementById('public-access-error');
      errorMessage.hidden = false;
      errorMessage.textContent =
        'Public view settings could not be loaded. Contact the account owner.';
    }
  }
}

el('public-visibility-form').addEventListener('submit', savePublicVisibility);
el('public-visibility-form').addEventListener('change', updateVisibilityCounts);
document.querySelectorAll('[data-quiz-level]').forEach(button => {
  button.addEventListener('click', () => {
    loadDailyQuiz(button.dataset.quizLevel);
  });
});
el('quiz-next').addEventListener('click', advanceQuiz);
el('quiz-previous').addEventListener('click', goToPreviousQuizQuestion);
el('quiz-submit').addEventListener('click', () => {
  submitQuizAnswer(quizSelectedIndex);
});
el('quiz-play-again').addEventListener('click', () => {
  loadDailyQuiz(quizLevel, true);
});
el('quiz-details-button').addEventListener('click', () => {
  quizDetailsVisible = !quizDetailsVisible;
  renderQuiz();
});
el('daily-practice-folder').addEventListener('toggle', event => {
  if (event.currentTarget.open && !quizLoading && !quizQuestions.length) {
    loadDailyQuiz(quizLevel);
  }
});
el('quiz-history-folder').addEventListener('toggle', event => {
  if (event.currentTarget.open) loadQuizHistory();
});
el('quiz-history-refresh').addEventListener('click', loadQuizHistory);
document.querySelectorAll('.visibility-select').forEach(button => {
  button.addEventListener('click', () => {
    const checked = button.dataset.checked === 'true';
    el(button.dataset.target).querySelectorAll('input[type="checkbox"]')
      .forEach(input => {
        input.checked = checked;
      });
    updateVisibilityCounts();
  });
});
initializeDashboard();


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
      { name: "INDEX-ADHUNIK", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1cHZ_7cUAFIm4dAXTmyK7898ZypQCLpz2MH4OJDdRMUg/edit?gid=0#gid=0" },
      { name: "Purchase Orders", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/13s8NTK3aUSDTdL-Jn1vFDyTb2D16Tg52keC0vmTLY7U/edit?gid=0#gid=0" },
      { name: "Purchase FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1vwCJPps_BQT1FZPJKX_woILtx5nrw1eiUzbyzWDcKmA/edit?gid=663292535#gid=663292535" },
      { name: "MIS Reports", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1DmXAi00MwqVEma9TlKDBLFfsOgEAACd9ta3m_RwdIEE/edit?gid=1260482271#gid=1260482271" },
      { name: "GeM Documentation Tracker", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1u5yd7L414E1i3nUhkkjLIbaTo8hYjSlEMl8wOdxaGy0/edit?gid=924514190#gid=924514190" },
      { name: "Authorization Letter For All", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/10f6ibV-fwDbIdRg9vBfO0FJbi8URP4H9G2qV7bd-2Y4/edit?gid=0#gid=0" },
      { name: "BIS/BEE Renewal FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1tQJuVAcvb20lSbnPcGsxClJe61bWc-AOHUPTqW5JqSk/edit?gid=1202280141#gid=1202280141" },
      { name: "D2C FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1Qqckt0Ly9t0VynfvhyUTLI9rYZ6eoZbIcVvaDzPL_HE/edit?gid=1241885549#gid=1241885549" },
      { name: "EPBG Tracking System FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1ivFO6rH8jskM_5OYNPZGE1ym1LnIydfTzGTfm6esfrY/edit?gid=1719563645#gid=1719563645" },
      { name: "NEW IMS 2026", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1ysfDANf9rjH14kMkcYFwHTnF8TbFvQJrzTKOcW7C3_Q/edit?gid=620398992#gid=620398992" },
      { name: "NEW O2D FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1aMKnqtwIpE-7-mOlufqw2LhuKO44Tclx-9uR8caZ-3s/edit?gid=1241885549#gid=1241885549" },
      { name: "OTD SHEET", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1JmrmsjpZ3aSZi3EYIcqSL6TVgu-K7h2Kryhs2-_qB-A/edit?gid=1357161641#gid=1357161641" },
      { name: "PAYMENT COLLECTION TRACKER", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1hcKWewP34fblJtH353W_wnX3pC9XqsnnEjxGGoUb-Ss/edit?gid=358240840#gid=358240840" },
      { name: "Purchase Import FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1L90gnu8FvswnBl9cHSZYu4-NsJo_IHTphgNBpKErcuI/edit?gid=1846557276#gid=1846557276" },
      { name: "Sales Enquiry FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1aRD8oSCl-puRCIE7lbXEKQbj5arvP2UONnbFqlx2IqU/edit?gid=50584097#gid=50584097" },
      { name: "Ultimate Checklist", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1MQ30DFu6ntAW8k12NL-UT9x3FOmnXqABjoW6TCxSHLY/edit?gid=1009960712#gid=1009960712" },
      { name: "Login-Logout Visiting Sites", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1Jp7zcKvrzaplhgdMWISeRRqu5lQR9pyeHzZM-LLjkAE/edit?gid=826345538#gid=826345538" },
      { name: "CMS Payment FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1poo4pc9emzA7AOddG0v6awP47Zh1idNN/edit?gid=1975297522#gid=1975297522" },
      { name: "Contractor MS FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1RQYCgCSCWwIy1EELl7dpBn1X2uSwwSZj/edit?gid=1426114832#gid=1426114832" },
      { name: "HR Induction FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1r0QcHipnUvLWrJYGUdrZtcKLDRouNKA8/edit?gid=687219416#gid=687219416" },
      { name: "New Project FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1JKJHHUnDatGnYm9fCSihjX8S5LKeY-0bHfJbZ2wXBUI/edit?gid=0#gid=0" },
      { name: "On Site Issue FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1H0g1gS63RpN4fnn2ncBGLJY57hVZq69K/edit?gid=127305178#gid=127305178" },
      { name: "PMS 1.0", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1kS7S9AfZ8zZI7xFk2lV3Uymf8HKvhJnH/edit?gid=414340520#gid=414340520" },
      { name: "SCT FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1b6OVu-WAwCinweTkWAIUryts8OL_YwPl/edit?gid=1479834982#gid=1479834982" },
      { name: "Site Extra Work - FMS Sheet", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1JDSOhd3u7oeT-Iq2JHa4SCTmsc4Rp4oh/edit?gid=1389956250#gid=1389956250" },
      { name: "VENDOR MS SHEET", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1mvkFKdEpCgdvUZbFITyJUvwyCIZOGdNy/edit?gid=1811421984#gid=1811421984" },
      { name: "SALES/INQUIRY FMS", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1F-qXlZPvo9VcOrFUEVQlIBIqY5QsAcj8K08YfYeipnU/edit?gid=1924455822#gid=1924455822" },
      { name: "PURCHASE FMS (RWE)", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1hQ7iGNjKrRg8pc0bv67MV98pDEDepHRotklwE9-Bh2c/edit?gid=0#gid=0" },
      { name: "HELP TICKET", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/1M8hr-zv3uzI9PLsLKA1iXe7FKPuiX4xC/edit?gid=1226175856#gid=1226175856" },
      { name: "Index RWE", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/12OXATB3BQSCTWTdpuQiH8w0pT4YIyEY8/edit?gid=1838792473#gid=1838792473" },
      { name: "AUDIT REPORT", type: "Google Sheet", icon: "📊", url: "https://docs.google.com/spreadsheets/d/17VdxiHLj1FOBx5maUq2g47gjPMrMlC9A/edit?gid=1352950425#gid=1352950425" },
    ]
  },
  {
    id: "powerbi",
    name: "Power BI",
    icon: "📈",
    description: "Power BI dashboards and reports.",
    files: [
      { name: "Admin Dashboard", type: "Power BI", icon: "📈", url: "https://datastudio.google.com/reporting/545e442a-b8a6-4b6a-8b9d-70d9aa4f3e91" },
      { name: "GeM OEM Dashboard", type: "Power BI", icon: "📈", url: "https://datastudio.google.com/reporting/ed95b4f5-39a0-4bf3-917c-9983d9c31200" },
      { name: "Reseller Dashboard", type: "Power BI", icon: "📈", url: "https://datastudio.google.com/reporting/e23259d4-721b-4707-a4b4-baf3194113f8" }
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
      { name: "Weekly MIS Report", type: "PDF", icon: "📕", url: "https://docs.google.com/spreadsheets/d/1oQKGVl367quXcpwrTcmjniUlBeT82z4R/edit?gid=468082502#gid=468082502" },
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
