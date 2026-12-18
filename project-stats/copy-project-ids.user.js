// ==UserScript==
// @name         Insta360 项目 ID 一键复制
// @namespace    local.insta360.project-ids
// @version      2.6.0
// @description  统计数据统一入口：项目ID、进度、周报看板（筛选/排序/合计/合并/备份）、历史通过率和合并评论。
// @match        https://label.insta360.com/*
// @homepageURL  https://github.com/chengzi-1225/Insta360-chengzi
// @downloadURL  https://raw.githubusercontent.com/chengzi-1225/Insta360-chengzi/main/project-stats/copy-project-ids.user.js
// @updateURL    https://raw.githubusercontent.com/chengzi-1225/Insta360-chengzi/main/project-stats/copy-project-ids.user.js
// @grant        GM_setClipboard
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
'use strict';
if (window.top !== window.self || document.documentElement.hasAttribute('data-i360-stats-loaded')) return;
document.documentElement.setAttribute('data-i360-stats-loaded', '2.6.0');
const Core = (() => {
const DEFAULT_ORIGIN = 'https://label.insta360.com';
const FIELD_NAMES = ['url', 'reviewer', 'annotator', 'result', 'reason', 'comment', 'ratio', 'image', 'attachment'];
const HEADER_ALIASES = {
  url: ['url', '任务链接', '链接', '任务页面链接'], reviewer: ['reviewer', '质检员', '审核员'],
  annotator: ['annotator', '标注员'], result: ['result', '质检结果', '结果', '合格/不合格', '是否合格'],
  reason: ['reason', '问题类型'], comment: ['comment', '问题描述', '评论', '评论内容'],
  ratio: ['ratio', '构图比例', '比例'], image: ['image', '图片', '图片文件名', '图片名称'],
  attachment: ['attachment', '附件'],
};
const normalizedName = name => String(name || '').replace(/\s+/g, '');
const normalizedLabel = label => String(label || '').trim().replace(/\s/g, '').replace(/：/g, ':');

function taskIdentity(value, origin = DEFAULT_ORIGIN) {
  const base = new URL(origin);
  const url = new URL(String(value).trim(), base.origin);
  if (url.origin !== base.origin || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('任务链接必须属于当前标注平台');
  const project = /\/projects\/([1-9]\d*)(?:\/|$)/.exec(url.pathname);
  const task = url.searchParams.getAll('task');
  if (!project || task.length !== 1 || !/^[1-9]\d*$/.test(task[0])) throw new Error('任务链接缺少有效的项目 ID 或任务 ID');
  url.hash = '';
  return { project_id: project[1], task_id: task[0], key: `${project[1]}/${task[0]}`, url: url.href };
}

function readDelimited(text, delimiter) {
  const records = []; let cells = [], value = '', quoted = false, afterQuote = false, line = 1, startLine = 1;
  const field = () => { cells.push(value); value = ''; afterQuote = false; };
  const record = () => { field(); if (cells.some(cell => cell.trim())) records.push({ cells, line: startLine }); cells = []; startLine = line + 1; };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') { value += '"'; i++; } else { quoted = false; afterQuote = true; }
      } else {
        if (char === '\r' && text[i + 1] === '\n') { value += '\n'; line++; i++; }
        else { value += char; if (char === '\n' || char === '\r') line++; }
      }
    } else if (char === delimiter) field();
    else if (char === '\n' || char === '\r') {
      record(); line++; startLine = line;
      if (char === '\r' && text[i + 1] === '\n') i++;
    } else if (char === '"' && value === '' && !afterQuote) quoted = true;
    else {
      if (afterQuote && char.trim()) throw new Error(`第 ${line} 行引号后的分隔格式不正确`);
      if (!afterQuote) value += char;
    }
  }
  if (quoted) throw new Error(`第 ${startLine} 行的引号未闭合`);
  record(); return records;
}

function parseTable(input, origin = DEFAULT_ORIGIN) {
  const text = String(input || '').replace(/^\uFEFF/, '');
  const issues = [], rows = [];
  if (!text.trim()) return { rows, issues: [{ message: '请粘贴质检表，包含合格与不合格数据。' }] };
  // The first logical row determines the delimiter; quoted commas and tabs are ignored.
  const probe = text.replace(/^(?:[ \t]*\r\n|[ \t]*[\r\n])+/, '');
  let quoted = false, tabs = 0, commas = 0;
  for (let i = 0; i < probe.length; i++) {
    if (probe[i] === '"') { if (quoted && probe[i + 1] === '"') i++; else quoted = !quoted; }
    else if (!quoted && /[\r\n]/.test(probe[i])) break;
    else if (!quoted && probe[i] === '\t') tabs++;
    else if (!quoted && probe[i] === ',') commas++;
  }
  let records;
  try { records = readDelimited(text, tabs ? '\t' : ',', origin); }
  catch (error) { return { rows, issues: [{ message: error.message }] }; }
  if (!tabs && !commas) return { rows, issues: [{ message: '请从表格复制完整的列，或导入 CSV / TSV / TXT 文件。' }] };
  let positions = FIELD_NAMES.map((_, i) => i);
  const first = records[0]?.cells.map(cell => cell.trim()) || [];
  const isHeader = first.some(cell => HEADER_ALIASES.url.includes(cell.toLowerCase()));
  if (isHeader) {
    positions = FIELD_NAMES.map(name => first.findIndex(cell => HEADER_ALIASES[name].includes(cell.toLowerCase())));
    const missing = ['url', 'annotator', 'result'].filter(name => positions[FIELD_NAMES.indexOf(name)] < 0);
    if (missing.length) return { rows, issues: [{ source_row: records[0].line, message: '表头至少需要“任务链接、标注员、质检结果”三列。' }] };
    records.shift();
  }
  for (const record of records) {
    const row = { source_row: record.line };
    try {
      if (!isHeader && record.cells.length !== 9) throw new Error(`无表头数据需要 9 列，当前 ${record.cells.length} 列。顺序为：链接、质检员、标注员、质检结果、问题类型、问题描述、构图比例、图片、附件。`);
      if (isHeader && record.cells.length !== first.length) throw new Error('本行列数与表头不同，请检查引号或分隔符。');
      FIELD_NAMES.forEach((field, i) => { row[field] = positions[i] >= 0 ? String(record.cells[positions[i]] ?? '').trim() : ''; });
      const identity = taskIdentity(row.url, origin);
      Object.assign(row, identity, { url: row.url });
      if (!row.annotator) throw new Error('标注员不能为空');
      if (!['合格', '不合格'].includes(row.result)) throw new Error('质检结果必须为“合格”或“不合格”');
      rows.push(row);
    } catch (error) { issues.push({ source_row: record.line, message: error.message }); }
  }
  if (!records.length) issues.push({ message: '表格中没有质检数据。' });
  return { rows, issues };
}

function annotationName(annotation) {
  const user = annotation.completed_by;
  if (user && typeof user === 'object') {
    const name = `${user.first_name || ''}${user.last_name || ''}`.trim();
    if (name) return name;
  }
  // created_username commonly contains "姓 名 email, ID".
  const raw = annotation.created_username || (typeof user === 'object' ? user?.username : '');
  return String(raw || '').split(/\s+/).filter(part => part && !/@/.test(part) && !/^[\d,，]+$/.test(part)).join('');
}

function selectVersion(task, annotator, useDrafts) {
  if (!Array.isArray(task.annotations)) throw new Error('任务详情缺少已提交标注列表');
  const active = task.annotations.filter(a => a && !a.was_cancelled);
  const matches = active.filter(a => normalizedName(annotationName(a)) === normalizedName(annotator));
  const annotation = active.length === 1 ? active[0] : matches.length === 1 ? matches[0] : null;
  if (!annotation) throw new Error(active.length ? '存在多个候选标注，无法唯一对应到该标注员' : '没有可用的已提交标注');
  const knownName = annotationName(annotation);
  if (knownName && normalizedName(knownName) !== normalizedName(annotator)) throw new Error(`质检表标注员“${annotator}”与任务标注员“${knownName}”不同`);
  let selected = annotation, version = '已提交标注';
  if (useDrafts) {
    if (task.drafts != null && !Array.isArray(task.drafts)) throw new Error('任务草稿格式不正确');
    const drafts = (task.drafts || []).filter(d => d && d.result != null);
    if (drafts.some(d => d.annotation == null) && active.length > 1) throw new Error('存在未关联标注的草稿，无法唯一对应到该标注员');
    const available = drafts.filter(d => d.annotation == null || String(typeof d.annotation === 'object' ? d.annotation.id : d.annotation) === String(annotation.id));
    if (available.length) {
      const stamp = d => {
        const date = Date.parse(d.updated_at || d.created_at || '');
        if (!Number.isFinite(date)) throw new Error('草稿缺少有效时间，无法确定最新版本');
        return date;
      };
      available.forEach(stamp);
      selected = [...available].sort((a, b) => stamp(b) - stamp(a) || Number(b.id || 0) - Number(a.id || 0))[0];
      version = '最新草稿';
    }
  }
  if (!Array.isArray(selected.result)) throw new Error('选用的标注版本缺少有效框数据');
  return { selected, annotation, version };
}

function calculate(inputRows, taskDataByKey, { useDrafts = true } = {}) {
  const qc = inputRows.map(row => ({ ...row, original_region_id: '', matched_region_id: '', region_key: '', match_method: '' }));
  const issues = [], mappingNotes = [], tasks = [], regions = [], groups = new Map(), peopleMap = new Map();
  const addIssue = (row, message, code) => {
    issues.push({ source_row: row.source_row, project_id: String(row.project_id || ''), task_id: String(row.task_id || ''), annotator: row.annotator, code, message });
    const person = peopleMap.get(normalizedName(row.annotator)); if (person) person.incomplete = true;
  };
  for (const row of qc) {
    row.project_id = String(row.project_id); row.task_id = String(row.task_id);
    const nameKey = normalizedName(row.annotator), key = `${row.project_id}/${row.task_id}`;
    if (!peopleMap.has(nameKey)) peopleMap.set(nameKey, { annotator: row.annotator, taskKeys: new Set(), incomplete: false });
    peopleMap.get(nameKey).taskKeys.add(key);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const taskRegions = new Map();
  for (const [key, records] of groups) {
    const row = records[0];
    const info = { project_id: row.project_id, task_id: row.task_id, annotator: row.annotator, url: String(row.url || '').split('#')[0], region_count: null, error_count: null, pass_count: null, pass_rate: null, version: '', version_id: '', updated_at: '', annotation_id: '', issue: '' };
    tasks.push(info);
    try {
      if (new Set(records.map(r => normalizedName(r.annotator))).size !== 1) throw new Error('同一任务在质检表中有多个标注员，请先核对归属');
      if (records.some(r => !['合格', '不合格'].includes(r.result))) throw new Error('质检结果只能是合格或不合格');
      const task = taskDataByKey instanceof Map ? taskDataByKey.get(key) : taskDataByKey[key];
      if (!task || task.error) throw new Error(task?.error || '未读取到任务详情');
      const projectId = typeof task.project === 'object' ? task.project?.id : task.project;
      if (String(task.id) !== row.task_id || String(projectId) !== row.project_id) throw new Error('接口返回的项目或任务 ID 与链接不一致');
      const { selected, annotation, version } = selectVersion(task, row.annotator, useDrafts);
      info.version = version; info.version_id = String(selected.id ?? ''); info.updated_at = selected.updated_at || selected.created_at || ''; info.annotation_id = annotation.id;
      const unique = new Map();
      for (const item of selected.result) {
        if (!item || !['rectanglelabels', 'rectangle'].includes(item.type)) continue;
        if (typeof item.id !== 'string' || !item.id.trim()) throw new Error('标注框缺少有效 ID，无法准确计数');
        const labelValues = item.value?.rectanglelabels || item.value?.labels || [];
        const labels = Array.isArray(labelValues) ? labelValues.map(String) : [];
        const existing = unique.get(item.id);
        if (existing) { existing.labels = [...new Set([...existing.labels, ...labels])]; existing.label = existing.labels.join('、'); continue; }
        unique.set(item.id, { key: `${key}/${item.id}`, project_id: row.project_id, task_id: row.task_id, annotator: row.annotator, region_id: item.id, label: labels.join('、'), labels, version, error: 0, qc_source_rows: [] });
      }
      info.region_count = unique.size;
      if (!unique.size) throw new Error('选用版本没有可统计的矩形框，请核对任务或草稿');
      taskRegions.set(key, unique); regions.push(...unique.values());
    } catch (error) {
      info.issue = error.message;
      for (const record of records) addIssue(record, error.message, 'TASK');
    }
  }
  for (const row of qc) {
    if (row.result !== '不合格') continue;
    const key = `${row.project_id}/${row.task_id}`, available = taskRegions.get(key);
    if (!available) { row.match_method = '任务待核对'; continue; }
    try {
      let image = String(row.image || ''); try { image = decodeURIComponent(image); } catch { /* Keep literal filename. */ }
      const original = /QC_(\d+)_(.+?)_([0-9a-fA-F]{10})\.png(?:[?#\s]|$)/i.exec(image);
      if (original && original[1] !== row.task_id) throw new Error('质检图片里的任务 ID 与链接不同');
      row.original_region_id = original?.[2] || '';
      let region = available.get(row.original_region_id), method = '原框ID匹配';
      if (!region) {
        const ratio = normalizedLabel(row.ratio);
        const candidates = [...available.values()].filter(r => ratio && r.labels.some(label => normalizedLabel(label) === ratio));
        if (candidates.length !== 1) throw new Error(candidates.length ? `“${row.ratio}”对应 ${candidates.length} 个框，无法唯一确定错误 ID` : `找不到错误框 ID，且“${row.ratio || '未填写比例'}”无法唯一对应`);
        region = candidates[0];
        method = row.original_region_id ? '原ID已变更，按同任务唯一比例匹配' : '图片字段未带ID，按同任务唯一比例匹配';
      }
      row.matched_region_id = region.region_id; row.region_key = region.key; row.match_method = method;
      region.error = 1;
      if (!region.qc_source_rows.includes(row.source_row)) region.qc_source_rows.push(row.source_row);
      if (method !== '原框ID匹配') mappingNotes.push({ source_row: row.source_row, project_id: row.project_id, task_id: row.task_id, original_region_id: row.original_region_id, matched_region_id: row.matched_region_id, match_method: method });
    } catch (error) { row.match_method = '待核对'; addIssue(row, error.message, 'REGION'); }
  }
  for (const task of tasks) {
    const key = `${task.project_id}/${task.task_id}`, own = taskRegions.get(key);
    const ownIssues = issues.filter(i => `${i.project_id}/${i.task_id}` === key);
    task.issue = [...new Set(ownIssues.map(i => i.message))].join('；');
    if (!own) continue;
    task.error_count = [...own.values()].filter(r => r.error).length;
    if (!ownIssues.length) { task.pass_count = task.region_count - task.error_count; task.pass_rate = 1 - task.error_count / task.region_count; }
  }
  if (!groups.size) issues.push({ code: 'EMPTY', message: '没有可统计的质检记录' });
  const people = [...peopleMap.entries()].map(([key, person]) => {
    const own = tasks.filter(t => normalizedName(t.annotator) === key);
    const count = own.reduce((n, t) => n + (t.region_count || 0), 0), errors = own.reduce((n, t) => n + (t.error_count || 0), 0);
    const valid = !person.incomplete && count > 0;
    return { annotator: person.annotator, task_count: person.taskKeys.size, region_count: valid ? count : null, error_count: valid ? errors : null, pass_count: valid ? count - errors : null, pass_rate: valid ? 1 - errors / count : null };
  });
  const count = regions.length, errors = regions.filter(r => r.error).length, complete = !issues.length;
  return { people, tasks, regions, qc, issues, complete, mappingNotes, totals: { tasks: groups.size, regions: count, errors, passes: complete ? count - errors : null, pass_rate: complete && count ? 1 - errors / count : null } };
}

function toCSV(headers, rows) {
  const cell = value => {
    let text = String(value ?? '');
    // Spreadsheet programs interpret these prefixes as formulas, even inside CSV quotes.
    if (/^[\s\uFEFF]*[=+@-]/.test(text)) text = `'${text}`;
    const escaped = text.replace(/"/g, '""');
    return /[",\r\n]/.test(escaped) ? `"${escaped}"` : escaped;
  };
  return '\uFEFF' + [headers, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

async function fetchTaskJSON(url, { fetchImpl = globalThis.fetch, signal, timeoutMs = 20000, maxAttempts = 3, retryDelayMs = 500, allowArray = false } = {}) {
  const abortError = () => new DOMException('已停止读取', 'AbortError');
  const pause = ms => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) throw abortError();
    const request = new AbortController(); let timedOut = false;
    const cancel = () => request.abort(); signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => { timedOut = true; request.abort(); }, timeoutMs);
    let retry = false, delay = retryDelayMs * (attempt + 1);
    try {
      const response = await fetchImpl(url, { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store', signal: request.signal });
      if (!response.ok) {
        retry = [408, 429].includes(response.status) || response.status >= 500;
        const retryAfter = response.headers?.get?.('Retry-After');
        if (retryAfter && Number.isFinite(Number(retryAfter))) delay = Math.max(delay, Math.min(15000, Number(retryAfter) * 1000));
        throw new Error([401, 403].includes(response.status) ? `HTTP ${response.status}：请确认已登录且有任务查看权限` : `HTTP ${response.status}：任务读取失败`);
      }
      const type = response.headers?.get?.('content-type');
      if (type && !/\bjson\b/i.test(type)) throw new Error('接口返回的不是 JSON，请确认登录状态');
      const data = await response.json();
      if (!data || typeof data !== 'object' || (!allowArray && Array.isArray(data))) throw new Error('接口返回格式不正确');
      return data;
    } catch (error) {
      if (signal?.aborted) throw abortError();
      if (timedOut) { retry = true; error = new Error('任务读取超时，请稍后重试'); }
      else if (error instanceof TypeError || error.name === 'NetworkError') retry = true;
      if (!retry || attempt === maxAttempts - 1) throw error;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
    await pause(delay);
  }
  throw new Error('没有执行有效的读取请求');
}

const HISTORY_DEFAULT_ORIGIN = 'https://label.insta360.com';
const POSITIVE_ID = /^[1-9]\d*$/;
const ACCEPTED = new Set(['REVIEWED_ACCEPTED', 'REVIEW_ACCEPTED', 'ACCEPTED', 'APPROVED', 'PASS', 'PASSED', '通过', '审核通过']);
const REJECTED = new Set(['REVIEWED_REJECTED', 'REVIEW_REJECTED', 'REJECTED', 'REJECT', '审核驳回', '审核未通过']);
const NON_REVIEW = new Set(['ANNOTATED', 'TASK_ANNOTATED', 'REWORK', 'REPAIR', 'CREATED', 'PENDING', 'PENDING_ANNOTATION', 'APPEALED', 'APPEAL_ACCEPTED', 'APPEAL_REJECTED', 'ACCEPTANCE_ACCEPTED', 'ACCEPTANCE_REJECTED']);

function text(value) {
  return String(value ?? '').trim();
}

function id(value) {
  const raw = value && typeof value === 'object' ? value.id ?? value.value : value;
  return POSITIVE_ID.test(text(raw)) ? text(raw) : '';
}

function normalized(value) {
  return text(value).replace(/[\s-]+/g, '_').toUpperCase();
}

function recordValues(record) {
  const values = [];
  for (const key of ['state', 'status', 'current_state', 'currentStatus', 'workflow_state', 'workflowState', 'previous_state', 'previousStatus', 'previous_status', 'transition_name', 'transition', 'action', 'result']) {
    if (record && record[key] != null) values.push(record[key]);
  }
  const context = record?.context_data && typeof record.context_data === 'object' ? record.context_data : null;
  if (context) for (const key of ['state', 'status', 'previous_state', 'result', 'review_result', 'review_status']) if (context[key] != null) values.push(context[key]);
  return values;
}

function parseProjectIds(input) {
  const values = text(input).split(/[,，;；\s]+/).filter(Boolean);
  if (!values.length || values.some(value => !POSITIVE_ID.test(value))) throw new Error('项目 ID 必须是正整数，可用空格、换行或逗号分隔');
  return [...new Set(values)];
}

function cardLink(card) {
  const outer = typeof card?.closest === 'function' ? card.closest('a[href]') : null;
  const inner = typeof card?.querySelector === 'function' ? card.querySelector('a[href]') : null;
  const href = outer?.getAttribute?.('href') || inner?.getAttribute?.('href') || card?.getAttribute?.('href') || '';
  return text(href);
}

function cardTitle(card) {
  for (const selector of ['.ls-project-card__title-text', '.ls-project-card__title', '[data-project-title]']) {
    const node = typeof card?.querySelector === 'function' ? card.querySelector(selector) : null;
    const value = text(node?.textContent || node?.getAttribute?.('data-project-title'));
    if (value) return value.replace(/\s+/g, ' ');
  }
  return '';
}

function extractCurrentProjectCards(root = globalThis.document, currentURL = '') {
  const source = root && typeof root.querySelectorAll === 'function' ? root : null;
  const found = new Map();
  const cards = source ? [...source.querySelectorAll('.ls-project-card')] : [];
  for (const card of cards) {
    const href = cardLink(card);
    const match = /\/projects\/([1-9]\d*)(?:\/|$)/.exec(href);
    if (!match || found.has(match[1])) continue;
    found.set(match[1], { project_id: match[1], project_name: cardTitle(card) });
  }
  if (!found.size && currentURL) {
    const match = /\/projects\/([1-9]\d*)(?:\/|$)/.exec(String(currentURL));
    if (match) found.set(match[1], { project_id: match[1], project_name: '' });
  }
  return [...found.values()];
}

function classifyHistoryStatus(record) {
  const stateValue = record?.state ?? record?.current_state ?? record?.currentStatus ?? record?.workflow_state ?? record?.workflowState ?? record?.status;
  if (stateValue != null && NON_REVIEW.has(normalized(stateValue))) return '';
  for (const value of recordValues(record)) {
    const raw = text(value);
    const norm = normalized(raw);
    if (ACCEPTED.has(raw) || ACCEPTED.has(norm) || /(?:REVIEW|审核).*?(?:ACCEPT|PASS|通过)/i.test(raw)) return '通过';
    if (REJECTED.has(raw) || REJECTED.has(norm) || /(?:REVIEW|审核).*?(?:REJECT|FAIL|驳回|未通过)/i.test(raw)) return '驳回';
  }
  return '';
}

function eventTime(row) {
  const value = row?.created_at ?? row?.createdAt ?? row?.timestamp ?? row?.time;
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : 0;
}

function localDayBoundary(value, end = false) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  if (!match) throw new Error('日期必须使用 YYYY-MM-DD 格式');
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), end ? 23 : 0, end ? 59 : 0, end ? 59 : 0, end ? 999 : 0);
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) throw new Error('日期无效');
  return date.getTime();
}

function filterHistoryRows(rows, { start = '', end = '' } = {}) {
  if (!Array.isArray(rows)) throw new TypeError('历史记录必须是数组');
  const from = localDayBoundary(start, false);
  const to = localDayBoundary(end, true);
  if (from != null && to != null && from > to) throw new Error('开始日期不能晚于结束日期');
  return rows.filter(row => {
    const time = eventTime(row);
    return time && (from == null || time >= from) && (to == null || time <= to);
  });
}

function userId(value) {
  const raw = value && typeof value === 'object'
    ? value.user_id ?? value.id ?? value.value ?? value.user?.id
    : value;
  return POSITIVE_ID.test(text(raw)) ? text(raw) : '';
}

function createdUsernameName(value) {
  const raw = text(value)
    .replace(/[^\s,，]+@[^\s,，]+/g, ' ')
    .replace(/[,，]/g, ' ')
    .split(/\s+/)
    .filter(part => part && !/^\d+$/.test(part))
    .join(' ');
  const normalized = raw.replace(/\s+/g, ' ').trim();
  return /[\u3400-\u9fff]/.test(normalized) ? normalized.replace(/\s/g, '') : normalized;
}

function displayName(value, { createdUsername = '', allowId = true } = {}) {
  if (value && typeof value === 'object') {
    const full = `${value.first_name || ''}${value.last_name || ''}`.trim();
    if (full) return full;
    const created = createdUsernameName(value.created_username ?? value.createdUsername ?? createdUsername);
    if (created) return created;
    return text(value.username || value.name || value.display_name || value.nickname || value.email || (allowId ? value.id : ''));
  }
  const raw = text(value);
  return allowId ? raw : (POSITIVE_ID.test(raw) ? '' : raw);
}

function taskAnnotatorMap(detail, task) {
  const map = new Map();
  for (const list of [detail?.annotators, task?.annotators]) {
    if (!Array.isArray(list)) continue;
    for (const value of list) {
      const key = userId(value);
      const name = displayName(value, { allowId: false });
      if (key && name) map.set(key, name);
    }
  }
  return map;
}

function addUserDirectoryRows(map, rows) {
  for (const value of Array.isArray(rows) ? rows : []) {
    const key = userId(value);
    const name = displayName(value, { allowId: false });
    if (key && name) map.set(key, name);
  }
  return map;
}

function candidateName(candidates, userMap) {
  let fallback = '';
  for (const [value, createdUsername] of candidates) {
    const name = resolvedName(value, userMap, createdUsername);
    if (!name) continue;
    if (!fallback) fallback = name;
    if (!/^用户ID \d+$/.test(name)) return name;
  }
  return fallback;
}

function resolvedName(value, userMap, createdUsername = '') {
  const key = userId(value);
  if (key && userMap?.has(key)) return userMap.get(key);
  const name = displayName(value, { createdUsername, allowId: false });
  if (name) return name;
  return key ? `用户ID ${key}` : '';
}

function annotatorOf(row, userMap) {
  const candidates = [
    [row?.annotator, row?.created_username],
    [row?.annotator_name, row?.created_username],
    [row?.completed_by, row?.created_username],
    [row?.created_by, row?.created_username],
    [row?.triggered_by, row?.created_username],
    [row?.user, row?.created_username],
  ];
  for (const [value, createdUsername] of candidates) {
    const name = resolvedName(value, userMap, createdUsername);
    if (name) return name;
  }
  return '';
}

function annotationForTask(detail, event) {
  const annotations = Array.isArray(detail?.annotations) ? detail.annotations.filter(value => value && !value.was_cancelled) : [];
  const requested = event?.annotation_id ?? event?.annotation?.id ?? event?.context_data?.annotation_id ?? event?.context_data?.annotation?.id;
  const match = requested == null ? null : annotations.find(value => String(value.id) === String(requested));
  if (match) return match;
  return [...annotations].sort((a, b) => eventTime(b) - eventTime(a))[0] || annotations[0] || null;
}

function projectOf(row) {
  return id(row?.project_id ?? row?.project ?? row?.context_data?.project_id);
}

function taskOf(row) {
  return id(row?.task_id ?? row?.task ?? row?.context_data?.task_id ?? row?.context_data?.task?.id);
}

function projectNameOf(row) {
  return text(row?.project_name ?? row?.project_title ?? row?.context_data?.project_name);
}

function aggregateHistory(rows) {
  if (!Array.isArray(rows)) throw new TypeError('历史记录必须是数组');
  const people = new Map();
  const projects = new Map();
  const issues = [];
  let pass = 0, reject = 0;
  for (const row of rows) {
    if (!row || typeof row !== 'object') { issues.push({ message: '历史记录格式不正确' }); continue; }
    const status = row.status || classifyHistoryStatus(row);
    if (!['通过', '驳回'].includes(status)) continue;
    const annotator = annotatorOf(row) || '未识别人员';
    const projectId = projectOf(row) || '未知项目';
    const projectName = projectNameOf(row);
    const personKey = annotator;
    const projectKey = projectId;
    if (!people.has(personKey)) people.set(personKey, { annotator, pass_count: 0, reject_count: 0, total_count: 0, pass_rate: null });
    if (!projects.has(projectKey)) projects.set(projectKey, { project_id: projectId, project_name: projectName, pass_count: 0, reject_count: 0, total_count: 0, pass_rate: null });
    const person = people.get(personKey), project = projects.get(projectKey);
    const passValue = status === '通过';
    if (passValue) { pass++; person.pass_count++; project.pass_count++; }
    else { reject++; person.reject_count++; project.reject_count++; }
    person.total_count++; project.total_count++;
  }
  const finish = item => ({ ...item, pass_rate: item.total_count ? item.pass_count / item.total_count : null });
  const peopleRows = [...people.values()].map(finish).sort((a, b) => a.annotator.localeCompare(b.annotator, 'zh-CN'));
  const projectRows = [...projects.values()].map(finish).sort((a, b) => a.project_id.localeCompare(b.project_id, 'en'));
  return { people: peopleRows, projects: projectRows, issues, totals: { pass_count: pass, reject_count: reject, total_count: pass + reject, pass_rate: pass + reject ? pass / (pass + reject) : null } };
}

function safeURL(value, base, origin) {
  const url = new URL(value, base);
  if (url.origin !== origin || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('分页地址必须属于当前登录网站');
  url.hash = '';
  return url.href;
}

function abortError() { return new DOMException('已停止读取', 'AbortError'); }

async function fetchHistoryPaged(url, { requestJSON, origin = HISTORY_DEFAULT_ORIGIN, signal, kind = '历史记录', onPage } = {}) {
  if (typeof requestJSON !== 'function') throw new TypeError('requestJSON 必须是函数');
  const rows = [], seen = new Set(), visited = new Set();
  let next = url, expected = null, base = `${origin}/`, page = 0;
  try {
    while (next) {
      if (signal?.aborted) throw abortError();
      const address = safeURL(next, base, origin);
      if (visited.has(address)) throw new Error(`${kind}分页地址重复`);
      visited.add(address);
      const data = await requestJSON(address, { signal });
      if (signal?.aborted) throw abortError();
      const batch = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : Array.isArray(data?.tasks) ? data.tasks : null;
      if (!batch) throw new Error(`${kind}接口返回格式不正确`);
      if (data && !Array.isArray(data) && data.count != null) {
        if (!Number.isSafeInteger(data.count) || data.count < 0) throw new Error(`${kind}数量格式不正确`);
        if (expected != null && expected !== data.count) throw new Error(`${kind}总数量发生变化`);
        expected = data.count;
      }
      for (const row of batch) {
        const key = row?.id == null ? `row:${rows.length}:${JSON.stringify(row)}` : String(row.id);
        if (!seen.has(key)) { seen.add(key); rows.push(row); }
      }
      page++;
      onPage?.({ page, count: rows.length, total: expected });
      next = Array.isArray(data) ? null : data.next || null;
      base = address;
    }
    if (expected != null && rows.length !== expected) throw new Error(`${kind}读取不完整：共 ${expected} 条，实际 ${rows.length} 条`);
    return rows;
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw abortError();
    error.partialRows = rows.slice();
    throw error;
  }
}

async function collectProjectHistory(projectIds, { requestJSON, origin = HISTORY_DEFAULT_ORIGIN, signal, start = '', end = '', onProgress, concurrency = 8 } = {}) {
  const projects = parseProjectIds(projectIds);
  // Validate the requested date range before making network calls.
  filterHistoryRows([], { start, end });
  const currentOrigin = new URL(origin).origin;
  const projectRows = await fetchHistoryPaged(`${currentOrigin}/api/projects/?ids=${projects.join(',')}&page_size=100`, { requestJSON, origin: currentOrigin, signal, kind: '项目' });
  const projectMap = new Map(projectRows.map(row => [id(row?.id), { project_id: id(row?.id), project_name: text(row?.title ?? row?.name) }]));
  const failures = [], raw = [], userDirectory = new Map();
  let userDirectoryPromise = null;
  const loadUserDirectory = () => {
    if (!userDirectoryPromise) {
      userDirectoryPromise = fetchHistoryPaged(`${currentOrigin}/api/users/?page_size=500`, { requestJSON, origin: currentOrigin, signal, kind: '用户' })
        .then(rows => { addUserDirectoryRows(userDirectory, rows); return true; })
        .catch(error => {
          if (error.name === 'AbortError') throw error;
          addUserDirectoryRows(userDirectory, error.partialRows || []);
          failures.push({ project_id: '', task_id: '', message: `用户姓名读取失败：${error.message}` });
          return false;
        });
    }
    return userDirectoryPromise;
  };
  for (const projectId of projects) {
    let tasks = [];
    try { tasks = await fetchHistoryPaged(`${currentOrigin}/api/tasks/?project=${projectId}&page_size=500`, { requestJSON, origin: currentOrigin, signal, kind: `项目 ${projectId} 任务`, onPage: info => onProgress?.({ phase: 'tasks', projectId, ...info }) }); }
    catch (error) { if (error.name === 'AbortError') throw error; failures.push({ project_id: projectId, task_id: '', message: error.message }); tasks = error.partialRows || []; }
    const validTasks = tasks.filter(task => id(task?.id) && id(task?.project ?? task?.project_id) === projectId);
    if (validTasks.some(task => userId(task?.annotator) || (Array.isArray(task?.annotators) && task.annotators.some(value => userId(value))))) void loadUserDirectory().catch(() => {});
    let cursor = 0, done = 0;
    async function worker() {
      while (cursor < validTasks.length) {
        if (signal?.aborted) throw abortError();
        const task = validTasks[cursor++], taskId = id(task.id);
        try {
          const detailPromise = requestJSON(`${currentOrigin}/api/tasks/${taskId}/`, { signal })
            .then(fetched => fetched && typeof fetched === 'object' ? fetched : task)
            .catch(() => task); // History rows remain useful even if task detail is unavailable.
          const historyPromise = fetchHistoryPaged(`${currentOrigin}/api/fsm/entities/task/${taskId}/history`, { requestJSON, origin: currentOrigin, signal, kind: `任务 ${taskId} 历史` });
          const [detail, rows] = await Promise.all([detailPromise, historyPromise]);
          const userMap = new Map(userDirectory);
          for (const [key, name] of taskAnnotatorMap(detail, task)) userMap.set(key, name);
          for (const event of rows) {
            const status = classifyHistoryStatus(event);
            if (!status) continue;
            const annotation = annotationForTask(detail, event);
            const candidates = [
              [event.annotator, event.created_username],
              [event.annotator_name, event.created_username],
              [event.annotation?.completed_by, event.annotation?.created_username],
              [event.context_data?.annotator, event.context_data?.created_username],
              [annotation?.completed_by, annotation?.created_username],
              [task.annotator, task.created_username],
              [task.annotators?.[0], task.created_username],
              [event.completed_by, event.created_username],
            ];
            let annotator = candidateName(candidates, userMap);
            if (/^用户ID \d+$/.test(annotator)) {
              await loadUserDirectory();
              const resolvedMap = new Map(userDirectory);
              for (const [key, name] of taskAnnotatorMap(detail, task)) resolvedMap.set(key, name);
              annotator = candidateName(candidates, resolvedMap);
            }
            raw.push({ ...event, project_id: projectId, project_name: projectMap.get(projectId)?.project_name || '', task_id: taskId, status, annotator: annotator || '未识别人员', task_url: `${currentOrigin}/workspaces/all/projects/${projectId}/data?task=${taskId}` });
          }
        } catch (error) {
          if (error.name === 'AbortError') throw error;
          failures.push({ project_id: projectId, task_id: taskId, message: error.message });
        }
        done++;
        onProgress?.({ phase: 'history', projectId, taskId, done, total: validTasks.length, count: raw.length });
      }
    }
    await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), validTasks.length || 1) }, worker));
  }
  const selected = filterHistoryRows(raw, { start, end });
  const aggregate = aggregateHistory(selected);
  return { projects, projectRows: projects.map(projectId => projectMap.get(projectId) || { project_id: projectId, project_name: '' }), rows: selected, allRows: raw, failures, ...aggregate, complete: failures.length === 0 };
}


const contextText = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const contextId = value => /^[1-9]\d*$/.test(String(value ?? '')) ? String(value) : '';
function contextAbort(signal) { if (signal?.aborted) throw new DOMException('已停止读取', 'AbortError'); }

// Read only project/workspace metadata; never scan task details for names.
async function loadProjectContexts(projectIds, { requestJSON, origin = 'https://label.insta360.com', signal, projectRows = [] } = {}) {
  if (!Array.isArray(projectIds) || !projectIds.length || projectIds.some(id => !contextId(id))) throw new Error('项目 ID 必须是正整数数组且不能为空');
  if (typeof requestJSON !== 'function') throw new TypeError('requestJSON 必须是函数');
  const ids = [...new Set(projectIds.map(String))];
  const contexts = new Map(ids.map(id => {
    const row = projectRows.find(p => String(p.project_id) === id) || {};
    return [id, {project_id: id, project_name: contextText(row.project_name), workspace_name: contextText(row.workspace_name), workspace_id: contextId(row.workspace_id)}];
  }));
  contextAbort(signal);
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100), url = new URL('/api/projects/', origin);
    url.searchParams.set('ids', batch.join(',')); url.searchParams.set('include', 'id,title,workspace,workspace_name'); url.searchParams.set('page_size', '100');
    let rows;
    try { rows = await fetchHistoryPaged(url.href, { requestJSON, origin, signal, kind: '项目名称' }); }
    catch (error) { contextAbort(signal); if (error.name === 'AbortError') throw error; rows = error.partialRows || []; }
    contextAbort(signal);
    for (const row of rows) {
      const id = contextId(row?.id); if (!batch.includes(id)) continue;
      const existing = contexts.get(id), workspace = row.workspace && typeof row.workspace === 'object' ? row.workspace : {};
      contexts.set(id, {...existing, project_name: contextText(row.title) || existing.project_name,
        workspace_name: contextText(row.workspace_name) || contextText(workspace.title) || contextText(workspace.name) || existing.workspace_name,
        workspace_id: contextId(workspace.id ?? row.workspace_id ?? row.workspace) || existing.workspace_id});
    }
  }
  if ([...contexts.values()].some(row => !row.workspace_name && row.workspace_id)) {
    let workspaces;
    try { workspaces = await fetchHistoryPaged(new URL('/api/workspaces', origin).href, {requestJSON, origin, signal, kind: '工作区名称'}); }
    catch (error) { contextAbort(signal); if (error.name === 'AbortError') throw error; workspaces = error.partialRows || []; }
    contextAbort(signal);
    const names = new Map(workspaces.map(row => [contextId(row?.id), contextText(row?.title) || contextText(row?.name)]));
    for (const row of contexts.values()) if (!row.workspace_name) row.workspace_name = names.get(row.workspace_id) || '';
  }
  contextAbort(signal);
  return [...contexts.values()].map(row => ({...row,
    ownership_key: row.workspace_name ? (row.workspace_id ? `workspace-id:${row.workspace_id}` : `workspace-name:${row.workspace_name}`) : `project:${row.project_id}`,
    project_name: row.project_name || `项目 ${row.project_id}`, workspace_name: row.workspace_name || row.project_name || `项目 ${row.project_id}`}));
}

function statsId(value) {
  const raw = String(value ?? '');
  return /^[1-9]\d*$/.test(raw) ? raw : '';
}
function statsAbort(signal) { if (signal?.aborted) throw new DOMException('已停止读取', 'AbortError'); }
function statsDate(value, end = false) {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error('日期必须使用 YYYY-MM-DD 格式');
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) throw new Error('日期无效');
  return `${value} ${end ? '23:59:59' : '00:00:00'}`;
}
function statsCount(value) { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function statsName(row) {
  const raw = String(row.name || `${row.first_name || ''} ${row.last_name || ''}`).replace(/\s+/g, ' ').trim();
  return (/[\u3400-\u9fff]/.test(raw) ? raw.replace(/\s/g, '') : raw) || `用户ID ${row.id}`;
}
function statsProduction(value) { return statsCount(value) ? value : null; }
function statsAddCount(a, b) { return a === null || b === null || !Number.isSafeInteger(a + b) ? null : a + b; }
function statsLabels(rows, key) { return [...new Set(rows.map(row => row[key]).filter(Boolean))].join('\n'); }
function statsFinish(row) { return { ...row, pass_rate: row.total_count ? row.pass_count / row.total_count : null }; }

// Same endpoint, role, project and time filters used by the platform's native
// statistics page. Each response row is a person/project aggregate, not an event.
async function collectProjectStatistics(projectIds, { requestJSON, origin = 'https://label.insta360.com', signal, start = '', end = '', onProgress, projectRows = [] } = {}) {
  if (!Array.isArray(projectIds) || !projectIds.length || projectIds.some(value => !statsId(value))) throw new Error('项目 ID 必须是正整数数组且不能为空');
  if (typeof requestJSON !== 'function') throw new TypeError('requestJSON 必须是函数');
  const ids = [...new Set(projectIds.map(String))];
  const from = statsDate(start), to = statsDate(end, true);
  if (from && to && from > to) throw new Error('开始日期不能晚于结束日期');
  const current = new URL(origin);
  if (!/^https?:$/.test(current.protocol) || current.username || current.password) throw new Error('当前网站地址无效');
  const address = new URL('/api/statistics/overview', current.origin);
  address.searchParams.set('role', 'annotator');
  address.searchParams.set('project_id', ids.join(','));
  if (from) address.searchParams.set('start_date', from);
  if (to) address.searchParams.set('end_date', to);
  const raw = [], failures = [], issues = [], seen = new Set();
  let expected = null, pageSize = 100, page = 1;
  statsAbort(signal);
  try {
    while (true) {
      statsAbort(signal);
      if (page > 10000) throw new Error('数据统计分页超过上限，未完整读取');
      address.searchParams.set('page', String(page));
      address.searchParams.set('page_size', String(pageSize));
      const data = await requestJSON(address.href, { signal });
      statsAbort(signal);
      if (!data || !Array.isArray(data.users_stats) || !statsCount(data.count) || data.error) throw new Error('数据统计接口格式不正确或查询失败');
      if (data.role != null && data.role !== 'annotator') throw new Error('数据统计角色与标注信息查询不一致');
      if (expected !== null && expected !== data.count) throw new Error('数据统计总数量发生变化，请重新读取');
      expected = data.count;
      if (data.page_size != null) {
        if (!statsCount(data.page_size) || !data.page_size) throw new Error('数据统计分页大小格式不正确');
        if (page > 1 && data.page_size !== pageSize) throw new Error('数据统计分页大小发生变化');
        pageSize = data.page_size;
      }
      if (raw.length + data.users_stats.length > expected) throw new Error('数据统计记录数量超过接口总数量');
      for (const row of data.users_stats) {
        if (!row || typeof row !== 'object' || !statsId(row.id) || !ids.includes(statsId(row.project_id))) throw new Error('数据统计人员或项目 ID 与选择范围不一致');
        const key = JSON.stringify([String(row.id), String(row.project_id)]);
        if (seen.has(key)) throw new Error('数据统计分页包含重复人员项目记录，未能确认完整性');
        seen.add(key); raw.push(row);
      }
      onProgress?.({ phase: 'statistics', done: raw.length, total: expected, page });
      statsAbort(signal);
      if (raw.length === expected) break;
      if (!data.users_stats.length) throw new Error('数据统计分页提前结束，未完整读取');
      // Some deployments return fewer rows than requested. Retain that effective
      // size for later pages when they do not report page_size explicitly.
      if (page === 1 && data.page_size == null) pageSize = data.users_stats.length;
      page++;
    }
  } catch (error) {
    statsAbort(signal);
    if (error?.name === 'AbortError') throw error;
    failures.push({ project_id: ids.join(','), task_id: '', message: `数据统计读取失败：${error.message}` });
  }
  statsAbort(signal);
  const people = new Map();
  const contexts = new Map(projectRows.map(row => [String(row.project_id), row]));
  const projects = new Map(ids.map(project_id => {
    const context = contexts.get(project_id) || {};
    return [project_id, { project_id, project_name: context.project_name || '', workspace_name: context.workspace_name || '', workspace_id: statsId(context.workspace_id),
      ownership_key: context.ownership_key || (context.workspace_name ? (statsId(context.workspace_id) ? `workspace-id:${context.workspace_id}` : `workspace-name:${context.workspace_name}`) : `project:${project_id}`),
      pass_count: 0, reject_count: 0, total_count: 0, annotation_count: 0, region_count: 0 }];
  }));
  const rows = [];
  for (const row of raw) {
    const projectId = String(row.project_id), userId = String(row.id), stat = row.stats;
    if (!stat || !statsCount(stat.review_passed) || !statsCount(stat.review_rejected_total) || !Number.isSafeInteger(stat.review_passed + stat.review_rejected_total)) {
      issues.push({ message: `项目 ${projectId} / ${statsName(row)}：通过或驳回数量缺失或无效，该行未计入。` }); continue;
    }
    const annotationCount = statsProduction(stat.submit_total), regionCount = statsProduction(stat.label__region ?? stat.total_regions);
    const productionNote = [annotationCount === null ? '标注数量缺失或无效' : '', regionCount === null ? 'Regions数量缺失或无效' : ''].filter(Boolean).join('；');
    const pass = stat.review_passed, reject = stat.review_rejected_total, total = pass + reject;
    const mismatch = stat.reviewed_total != null && (!statsCount(stat.reviewed_total) || stat.reviewed_total !== total);
    const note = [mismatch ? `平台被审核总量 ${stat.reviewed_total} 与通过+驳回 ${total} 不一致；通过率仍使用通过÷（通过+驳回）。` : '', productionNote].filter(Boolean).join('；');
    if (note) issues.push({ message: `项目 ${projectId} / ${statsName(row)}：${note}` });
    const project = projects.get(projectId);
    const projectName = String(row.project_title || project.project_name || `项目 ${projectId}`);
    const workspaceName = String(row.workspace_name || project.workspace_name || projectName);
    const workspaceId = statsId(row.workspace_id) || project.workspace_id;
    const ownershipKey = row.workspace_name ? (workspaceId ? `workspace-id:${workspaceId}` : `workspace-name:${workspaceName}`) : project.ownership_key;
    const personKey = JSON.stringify([ownershipKey, userId]);
    rows.push({ ownership_key: ownershipKey, workspace_name: workspaceName, annotation_count: annotationCount, region_count: regionCount, project_id: projectId, project_name: projectName, annotator_id: userId, annotator: statsName(row), pass_count: pass, reject_count: reject, total_count: total, pass_rate: total ? pass / total : null, source_reviewed_total: stat.reviewed_total ?? null, note });
    if (!people.has(personKey)) people.set(personKey, { ownership_key: ownershipKey, workspace_name: workspaceName, annotator_id: userId, annotator: statsName(row), pass_count: 0, reject_count: 0, total_count: 0, annotation_count: 0, region_count: 0 });
    project.project_name = projectName; project.workspace_name = workspaceName;
    for (const target of [people.get(personKey), project]) {
      target.pass_count += pass; target.reject_count += reject; target.total_count += total;
      target.annotation_count = statsAddCount(target.annotation_count, annotationCount); target.region_count = statsAddCount(target.region_count, regionCount);
    }
  }
  const peopleRows = [...people.values()].map(person => ({...statsFinish(person), project_name: statsLabels(rows.filter(row => row.ownership_key === person.ownership_key && row.annotator_id === person.annotator_id), 'project_name')})).sort((a, b) => a.workspace_name.localeCompare(b.workspace_name, 'zh-CN') || a.ownership_key.localeCompare(b.ownership_key, 'en', { numeric: true }) || a.annotator.localeCompare(b.annotator, 'zh-CN') || a.annotator_id.localeCompare(b.annotator_id, 'en', { numeric: true }));
  const names = new Map();
  for (const person of peopleRows) { if (!names.has(person.annotator)) names.set(person.annotator, new Set()); names.get(person.annotator).add(person.annotator_id); }
  for (const person of peopleRows) if (names.get(person.annotator).size > 1) person.annotator += `（ID ${person.annotator_id}）`;
  const totals = statsFinish(peopleRows.reduce((sum, row) => ({ pass_count: sum.pass_count + row.pass_count, reject_count: sum.reject_count + row.reject_count, total_count: sum.total_count + row.total_count, annotation_count: statsAddCount(sum.annotation_count, row.annotation_count), region_count: statsAddCount(sum.region_count, row.region_count) }), { pass_count: 0, reject_count: 0, total_count: 0, annotation_count: 0, region_count: 0 }));
  for (const project of projects.values()) { project.project_name ||= `项目 ${project.project_id}`; project.workspace_name ||= project.project_name; }
  return { source: 'data-statistics', projectIds: ids, projectRows: [...projects.values()].map(({ project_id, project_name, workspace_name }) => ({ project_id, project_name, workspace_name })), projects: [...projects.values()].map(statsFinish), people: peopleRows, totals, rows, allRows: raw, failures, issues, complete: failures.length === 0 && issues.length === 0 };
}

/**
 * Create an XLSX workbook without dependencies. Percent columns are zero based.
 * Keep helpers inside this function so the complete exporter can be inlined.
 */
function workbookBytes(sheets) {
  if (!Array.isArray(sheets)) throw new TypeError('sheets must be an array');
  if (sheets.length > 65530) throw new RangeError('Too many sheets for a ZIP32 workbook');

  const encoder = new TextEncoder();
  const namespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relationshipNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const usedNames = new Set();
  const files = [];

  function cleanText(value) {
    let result = '';
    for (const character of String(value)) {
      const point = character.codePointAt(0);
      if (point === 9 || point === 10 || point === 13 ||
          (point >= 0x20 && point <= 0xd7ff) ||
          (point >= 0xe000 && point <= 0xfffd) ||
          (point >= 0x10000 && point <= 0x10ffff)) result += character;
    }
    return result;
  }

  function xml(value) {
    const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\r': '&#13;' };
    return cleanText(value).replace(/[&<>"'\r]/g, character => escapes[character]);
  }

  function shortName(value, length) {
    const result = value.slice(0, length);
    return /[\ud800-\udbff]$/.test(result) ? result.slice(0, -1) : result;
  }

  function sheetName(value, index) {
    let base = cleanText(value == null ? '' : value)
      .replace(/[\[\]:*?\/\\\u0000-\u001f]/g, ' ')
      .trim().replace(/^'+|'+$/g, '').trim();
    if (!base) base = `Sheet${index + 1}`;
    if (base.toLowerCase() === 'history') base += '_';
    base = shortName(base, 31).replace(/'+$/g, '');
    let name = base;
    let number = 2;
    while (usedNames.has(name.toLowerCase())) {
      const suffix = ` (${number++})`;
      name = shortName(base, 31 - suffix.length) + suffix;
    }
    usedNames.add(name.toLowerCase());
    return name;
  }

  function columnName(index) {
    let name = '';
    for (let value = index + 1; value; value = Math.floor((value - 1) / 26)) {
      name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
    }
    return name;
  }

  function cell(value, reference, header, percentage) {
    const numeric = typeof value === 'number' && Number.isFinite(value);
    const style = header ? 1 : numeric && percentage ? 2 : 0;
    const start = `<c r="${reference}" s="${style}"`;
    if (value == null) return `${start}/>`;
    if (numeric) return `${start}><v>${value}</v></c>`;
    if (typeof value === 'boolean') return `${start} t="b"><v>${value ? 1 : 0}</v></c>`;
    return `${start} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  }

  function addFile(name, content) {
    files.push({ name: encoder.encode(name), data: encoder.encode(declaration + content) });
  }

  const normalized = (sheets.length ? sheets : [{ name: 'Sheet1', headers: [], rows: [] }]).map((sheet, index) => {
    if (!sheet || !Array.isArray(sheet.headers) || !Array.isArray(sheet.rows)) {
      throw new TypeError('Each sheet must contain headers and rows arrays');
    }
    if (sheet.rows.length > 1048575) throw new RangeError('A sheet cannot exceed 1048576 rows including its header');
    let columns = Math.max(1, sheet.headers.length);
    for (const row of sheet.rows) {
      if (!Array.isArray(row)) throw new TypeError('Each sheet row must be an array');
      columns = Math.max(columns, row.length);
    }
    if (columns > 16384) throw new RangeError('A sheet cannot exceed 16384 columns');
    return { ...sheet, name: sheetName(sheet.name, index), columns };
  });

  const sheetTags = [];
  const sheetRelationships = [];
  const sheetTypes = [];
  for (let index = 0; index < normalized.length; index++) {
    const sheet = normalized[index];
    const id = index + 1;
    const columns = Array.from({ length: sheet.columns }, (_, column) => columnName(column));
    const range = `A1:${columns.at(-1)}${sheet.rows.length + 1}`;
    const percentages = new Set(sheet.percentColumns || []);
    const widths = sheet.widths || [];
    const content = [
      `<worksheet xmlns="${namespace}">`,
      `<dimension ref="${range}"/>`,
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>',
      '<sheetFormatPr defaultRowHeight="15"/>',
      '<cols>',
    ];
    for (let column = 0; column < sheet.columns; column++) {
      const requested = widths[column];
      const width = typeof requested === 'number' && Number.isFinite(requested) && requested > 0 ? Math.min(255, requested) : 22;
      content.push(`<col min="${column + 1}" max="${column + 1}" width="${width}" customWidth="1"/>`);
    }
    content.push('</cols><sheetData><row r="1" ht="30" customHeight="1">');
    for (let column = 0; column < sheet.columns; column++) {
      content.push(cell(sheet.headers[column], `${columns[column]}1`, true, false));
    }
    content.push('</row>');
    for (let row = 0; row < sheet.rows.length; row++) {
      const rowNumber = row + 2;
      content.push(`<row r="${rowNumber}">`);
      for (let column = 0; column < sheet.columns; column++) {
        content.push(cell(sheet.rows[row][column], `${columns[column]}${rowNumber}`, false, percentages.has(column)));
      }
      content.push('</row>');
    }
    content.push(`</sheetData><autoFilter ref="${range}"/></worksheet>`);
    addFile(`xl/worksheets/sheet${id}.xml`, content.join(''));
    sheetTags.push(`<sheet name="${xml(sheet.name)}" sheetId="${id}" r:id="rId${id}"/>`);
    sheetRelationships.push(`<Relationship Id="rId${id}" Type="${relationshipNamespace}/worksheet" Target="worksheets/sheet${id}.xml"/>`);
    sheetTypes.push(`<Override PartName="/xl/worksheets/sheet${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  }

  addFile('xl/styles.xml', `<styleSheet xmlns="${namespace}">` +
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.00%"/></numFmts>' +
    '<fonts count="2"><font><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  addFile('xl/workbook.xml', `<workbook xmlns="${namespace}" xmlns:r="${relationshipNamespace}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheetTags.join('')}</sheets></workbook>`);
  addFile('xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheetRelationships.join('') +
    `<Relationship Id="rId${normalized.length + 1}" Type="${relationshipNamespace}/styles" Target="styles.xml"/></Relationships>`);
  addFile('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relationshipNamespace}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  addFile('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheetTypes.join('') + '</Types>');

  // ZIP32 stored entries keep this implementation usable offline in userscripts.
  const crcTable = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    crcTable[index] = value >>> 0;
  }
  let localSize = 0;
  let centralSize = 0;
  for (const file of files) {
    let crc = 0xffffffff;
    for (const byte of file.data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    file.crc = (crc ^ 0xffffffff) >>> 0;
    file.offset = localSize;
    localSize += 30 + file.name.length + file.data.length;
    centralSize += 46 + file.name.length;
  }
  const totalSize = localSize + centralSize + 22;
  if (totalSize > 0xffffffff) throw new RangeError('Workbook exceeds the ZIP32 size limit');
  const bytes = new Uint8Array(totalSize);
  const view = new DataView(bytes.buffer);
  const u16 = (offset, value) => view.setUint16(offset, value, true);
  const u32 = (offset, value) => view.setUint32(offset, value, true);
  let directoryOffset = localSize;
  for (const file of files) {
    const offset = file.offset;
    u32(offset, 0x04034b50);
    u16(offset + 4, 20);
    u16(offset + 12, 33); // DOS date: January 1, 1980; fixed for reproducibility.
    u32(offset + 14, file.crc);
    u32(offset + 18, file.data.length);
    u32(offset + 22, file.data.length);
    u16(offset + 26, file.name.length);
    bytes.set(file.name, offset + 30);
    bytes.set(file.data, offset + 30 + file.name.length);
    u32(directoryOffset, 0x02014b50);
    u16(directoryOffset + 4, 20);
    u16(directoryOffset + 6, 20);
    u16(directoryOffset + 14, 33);
    u32(directoryOffset + 16, file.crc);
    u32(directoryOffset + 20, file.data.length);
    u32(directoryOffset + 24, file.data.length);
    u16(directoryOffset + 28, file.name.length);
    u32(directoryOffset + 42, offset);
    bytes.set(file.name, directoryOffset + 46);
    directoryOffset += 46 + file.name.length;
  }
  u32(directoryOffset, 0x06054b50);
  u16(directoryOffset + 8, files.length);
  u16(directoryOffset + 10, files.length);
  u32(directoryOffset + 12, centralSize);
  u32(directoryOffset + 16, localSize);
  return bytes;
}

return {taskIdentity, parseTable, calculate, toCSV, fetchTaskJSON, parseProjectIds, extractCurrentProjectCards, classifyHistoryStatus, filterHistoryRows, aggregateHistory, fetchHistoryPaged, collectProjectHistory, loadProjectContexts, collectProjectStatistics, workbookBytes};
})();
const Comments = (() => {
const COMMENT_DEFAULT_ORIGIN = 'https://label.insta360.com';

function commentAbortError() {
  const error = new Error('已停止读取');
  error.name = 'AbortError';
  return error;
}

function commentCheckAbort(signal, error) {
  if (signal?.aborted || error?.name === 'AbortError') throw commentAbortError();
}

function commentOrigin(origin) {
  let url;
  try { url = new URL(origin || COMMENT_DEFAULT_ORIGIN); } catch { throw new Error('当前网站地址格式不正确'); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('当前网站必须使用有效的 HTTP 同源地址');
  return url.origin;
}

function commentSafeURL(value, base, origin, kind) {
  let url;
  try { url = new URL(value, base); } catch { throw new Error(`${kind}分页地址格式不正确`); }
  if (url.origin !== origin || !/^https?:$/.test(url.protocol)) throw new Error(`${kind}分页地址必须属于当前同源网站`);
  if (url.username || url.password) throw new Error(`${kind}分页地址不能包含登录凭据`);
  url.hash = '';
  return url;
}

function commentRequest(url, { requestJSON, signal }) {
  commentCheckAbort(signal);
  if (typeof requestJSON !== 'function') return Promise.reject(new TypeError('requestJSON must be a function'));
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(commentAbortError()); };
    const cleanup = () => signal?.removeEventListener('abort', abort);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    Promise.resolve().then(() => {
      commentCheckAbort(signal);
      return requestJSON(url, { signal });
    }).then(value => {
      cleanup();
      if (signal?.aborted) reject(commentAbortError());
      else resolve(value);
    }, error => {
      cleanup();
      reject(signal?.aborted || error?.name === 'AbortError' ? commentAbortError() : error);
    });
  });
}

function commentPositiveId(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : '';
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) ? value : '';
}

function commentReferenceId(value) {
  return commentPositiveId(value && typeof value === 'object' ? value.id : value);
}

function commentText(value) {
  if (value == null) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function commentMessage(error) {
  return error?.message || String(error || '未知错误');
}

function parseProjectIds(text) {
  const values = String(text ?? '').trim().split(/[,，\s]+/).filter(Boolean);
  if (!values.length || values.some(value => !commentPositiveId(value))) throw new Error('项目 ID 必须是正整数，可用英文逗号、中文逗号或空白分隔');
  return [...new Set(values)];
}

/**
 * Read documented array/results/comments/tasks pages. On incomplete reads the
 * rejected error carries partialRows, which callers can retain as partial data.
 */
async function fetchPagedRows(url, { requestJSON, origin = COMMENT_DEFAULT_ORIGIN, signal, kind = '记录', onPage } = {}) {
  commentCheckAbort(signal);
  const currentOrigin = commentOrigin(origin);
  const rows = [], ids = new Set(), visited = new Set();
  let next = url, base = `${currentOrigin}/`, expectedCount = null, page = 0;
  try {
    while (next) {
      commentCheckAbort(signal);
      const address = commentSafeURL(next, base, currentOrigin, kind);
      const canonical = new URL(address);
      canonical.searchParams.sort();
      if (visited.has(canonical.href)) throw new Error(`${kind}分页地址重复，未能完整读取`);
      if (page >= 10000) throw new Error(`${kind}分页超过安全上限，未能完整读取`);
      visited.add(canonical.href);
      const data = await commentRequest(address.href, { requestJSON, signal });
      commentCheckAbort(signal);
      let batch, following = null;
      if (Array.isArray(data)) batch = data;
      else if (data && typeof data === 'object') {
        const keys = ['results', 'comments', 'tasks'].filter(key => Object.hasOwn(data, key));
        if (keys.length !== 1 || !Array.isArray(data[keys[0]])) throw new Error(`${kind}接口分页结果格式不正确`);
        batch = data[keys[0]];
        if (Object.hasOwn(data, 'count')) {
          if (typeof data.count !== 'number' || !Number.isSafeInteger(data.count) || data.count < 0) throw new Error(`${kind}分页数量 count 格式不正确`);
          if (expectedCount !== null && expectedCount !== data.count) throw new Error(`${kind}分页总数量发生变化，未能确认完整性`);
          expectedCount = data.count;
        }
        following = data.next;
        if (following != null && typeof following !== 'string') throw new Error(`${kind}下一页地址格式不正确`);
      } else throw new Error(`${kind}接口返回格式不正确`);
      if (batch.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error(`${kind}页结果必须是对象数组，接口格式不正确`);
      for (const row of batch) {
        const id = row.id;
        const hasId = (typeof id === 'string' && id !== '') || (typeof id === 'number' && Number.isFinite(id));
        if (hasId) {
          const key = String(id);
          if (ids.has(key)) continue;
          ids.add(key);
        }
        rows.push(row);
      }
      page++;
      onPage?.({ page, url: address.href, count: rows.length, total: expectedCount, pageCount: batch.length });
      commentCheckAbort(signal);
      if (expectedCount !== null && rows.length > expectedCount) throw new Error(`${kind}唯一记录数量 ${rows.length} 超过 count ${expectedCount}，未能确认完整性`);
      next = following || null;
      base = address.href;
      if (!next && expectedCount !== null && rows.length !== expectedCount) throw new Error(`${kind}唯一记录数量 ${rows.length} 与 count ${expectedCount} 不一致或缺少下一页，未能完整读取`);
    }
    return rows;
  } catch (error) {
    commentCheckAbort(signal, error);
    const failure = new Error(commentMessage(error));
    failure.partialRows = rows.slice();
    throw failure;
  }
}

function commentName(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return /[\u3400-\u9fff]/.test(text) ? text.replace(/\s/g, '') : text;
}

function commentCreatedName(value) {
  return commentName(String(value ?? '').replace(/[^\s,，]+@[^\s,，]+/g, ' ').replace(/[,，]/g, ' ').split(/\s+/).filter(part => part && !/^\d+$/.test(part)).join(' '));
}

function commentUserName(value, users, createdUsername) {
  if (value && typeof value === 'object') {
    const full = commentName(`${value.first_name || ''} ${value.last_name || ''}`);
    if (full) return full;
    if (value.username) return commentName(value.username);
    const fallback = commentCreatedName(createdUsername);
    if (fallback) return fallback;
    return users.get(String(value.id)) || commentText(value.id);
  }
  const fallback = commentCreatedName(createdUsername);
  if (fallback) return fallback;
  return users.get(String(value)) || commentName(value);
}

function commentTime(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : 0;
}

function commentCompareId(a, b) {
  const left = String(a ?? ''), right = String(b ?? '');
  if (/^\d+$/.test(left) && /^\d+$/.test(right)) {
    const l = left.replace(/^0+(?=\d)/, ''), r = right.replace(/^0+(?=\d)/, '');
    return l.length - r.length || (l < r ? -1 : l > r ? 1 : 0);
  }
  return left < right ? -1 : left > right ? 1 : 0;
}

function commentCompare(a, b) {
  return commentTime(a.created_at) - commentTime(b.created_at) || commentCompareId(a.id, b.id);
}

function commentLatest(records, updated = false) {
  return records.filter(value => value && typeof value === 'object').reduce((latest, value) => {
    if (!latest) return value;
    const time = item => updated ? commentTime(item.updated_at) || commentTime(item.created_at) : commentTime(item.created_at);
    return time(value) > time(latest) || (time(value) === time(latest) && commentCompareId(value.id, latest.id) > 0) ? value : latest;
  }, null);
}

function commentFileName(task, origin) {
  const data = task?.data || {};
  const values = [data.filename, data.file_name, data.image, data.video, data.audio, task?.filename, task?.file_name, task?.image, task?.file_url, task?.url];
  for (const value of values) {
    if (typeof value !== 'string' || !value) continue;
    let name;
    try { name = new URL(value, origin).pathname.split('/').pop(); }
    catch { name = value.split(/[\\/]/).pop()?.split(/[?#]/)[0]; }
    if (name) { try { return decodeURIComponent(name); } catch { return name; } }
  }
  return '';
}

function commentImages(images, origin) {
  if (images == null) return '';
  return (Array.isArray(images) ? images : [images]).map(value => {
    if (typeof value !== 'string') return commentText(value);
    try { return new URL(value, origin).href; } catch { return value; }
  }).join('\n');
}

function commentBoolean(value) {
  return value === true || value === 1 || value === 'true' || value === '1';
}

async function commentFilteredTasks(projectId, { origin, requestJSON, signal, onPage }) {
  const address = new URL('/api/dm/tasks', origin);
  address.searchParams.set('project', projectId);
  address.searchParams.set('query', JSON.stringify({ filters: { conjunction: 'and', items: [{ filter: 'filter:tasks:comment_count', operator: 'greater', type: 'Number', value: 0 }] }, ordering: ['id'] }));
  const rows = [], seen = new Set();
  let page = 1, pageSize = 200, expected = null;
  try {
    while (true) {
      commentCheckAbort(signal);
      if (page > 10000) throw new Error('评论任务分页超过上限');
      address.searchParams.set('page', String(page)); address.searchParams.set('page_size', String(pageSize));
      const data = await commentRequest(address.href, { requestJSON, signal });
      commentCheckAbort(signal);
      if (!data || !Array.isArray(data.tasks) || !Number.isSafeInteger(data.total) || data.total < 0) throw new Error('评论任务筛选接口格式不正确');
      if (expected !== null && data.total !== expected) throw new Error('评论任务总数量发生变化');
      expected = data.total;
      if (data.page_size != null) {
        if (!Number.isSafeInteger(data.page_size) || data.page_size <= 0 || page > 1 && data.page_size !== pageSize) throw new Error('评论任务分页大小不正确或发生变化');
        pageSize = data.page_size;
      }
      if (rows.length + data.tasks.length > expected) throw new Error('评论任务数量超过筛选结果总数量');
      for (const row of data.tasks) {
        const taskId = commentPositiveId(row?.id);
        if (!taskId || seen.has(taskId)) throw new Error('评论任务筛选包含无效或重复任务，未能确认完整性');
        seen.add(taskId);
        rows.push(row.project == null && row.project_id == null ? { ...row, project_id: projectId } : row);
      }
      onPage?.({ count: rows.length, total: expected });
      commentCheckAbort(signal);
      if (rows.length === expected) return rows;
      if (!data.tasks.length) throw new Error('评论任务分页提前结束，未完整读取');
      if (page === 1 && data.page_size == null) pageSize = data.tasks.length;
      page++;
    }
  } catch (error) {
    commentCheckAbort(signal, error);
    const failure = new Error(commentMessage(error)); failure.partialRows = rows; throw failure;
  }
}

async function collectCommentProjects(projectIds, { origin = COMMENT_DEFAULT_ORIGIN, requestJSON, signal, onProgress, concurrency = 3, onlyCommented = false } = {}) {
  commentCheckAbort(signal);
  if (!Array.isArray(projectIds) || !projectIds.length || projectIds.some(id => !commentPositiveId(id))) throw new Error('项目 ID 必须是正整数数组且不能为空');
  const projects = [...new Set(projectIds.map(String))];
  const currentOrigin = commentOrigin(origin);
  if (typeof requestJSON !== 'function') throw new TypeError('requestJSON must be a function');
  const workers = Math.max(1, Math.min(3, Number.isFinite(concurrency) ? Math.floor(concurrency) : 3));
  const summaries = [], comments = [], failures = [], warnings = [], users = new Map();
  let commentCount = 0;
  const progress = (phase, projectId, done, total, message) => {
    commentCheckAbort(signal);
    onProgress?.({ phase, projectId, done, total, commentCount, message });
    commentCheckAbort(signal);
  };
  progress('users', '', 0, projects.length, '正在读取用户姓名');
  let userRows = [];
  try {
    userRows = await fetchPagedRows(`${currentOrigin}/api/users/?page_size=500`, { requestJSON, origin: currentOrigin, signal, kind: '用户' });
  } catch (error) {
    commentCheckAbort(signal, error);
    userRows = error.partialRows || [];
    warnings.push(`用户表读取失败，部分姓名可能显示为 ID：${commentMessage(error)}`);
  }
  for (const user of userRows) {
    if (user.id != null) users.set(String(user.id), commentUserName(user, new Map()) || String(user.id));
  }

  async function readTask(raw, projectId) {
    commentCheckAbort(signal);
    const taskId = commentPositiveId(raw.id);
    const pageUrl = `${currentOrigin}/workspaces/all/projects/${projectId}/data?task=${encodeURIComponent(taskId)}`;
    let detail = raw, detailFailure = '', commentFailure = '', list = [];
    try {
      const result = await commentRequest(`${currentOrigin}/api/tasks/${taskId}/`, { requestJSON, signal });
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('任务详情格式不正确');
      if (commentPositiveId(result.id) !== taskId || commentReferenceId(result.project) !== projectId ||
          (result.project_id != null && commentReferenceId(result.project_id) !== projectId)) throw new Error('任务详情的项目或任务 ID 与请求不一致');
      detail = result;
    } catch (error) {
      commentCheckAbort(signal, error);
      detailFailure = `任务详情读取失败：${commentMessage(error)}`;
    }
    // Keep the detail and comments failures independent while limiting the
    // total number of in-flight API tasks to the configured worker count.
    try {
      list = await fetchPagedRows(`${currentOrigin}/api/comments/?task=${encodeURIComponent(taskId)}`, { requestJSON, origin: currentOrigin, signal, kind: '评论' });
    } catch (error) {
      commentCheckAbort(signal, error);
      list = error.partialRows || [];
      commentFailure = `评论读取失败：${commentMessage(error)}`;
    }
    commentCheckAbort(signal);
    const validComments = [];
    for (const value of list) {
      if ((value.task != null && commentReferenceId(value.task) !== taskId) ||
          (value.project != null && commentReferenceId(value.project) !== projectId)) {
        const message = '评论的项目或任务 ID 与请求不一致';
        if (!commentFailure.includes(message)) commentFailure += `${commentFailure ? '；' : ''}评论读取失败：${message}`;
      } else validComments.push(value);
    }
    validComments.sort(commentCompare);
    if (onlyCommented && raw.comment_count != null && !commentFailure) {
      const expected = Number(raw.comment_count);
      if (!Number.isSafeInteger(expected) || expected < 0 || expected !== validComments.length) {
        commentFailure = `评论数量待核对：筛选时 ${raw.comment_count} 条，实际读取 ${validComments.length} 条；期间数量可能发生变化，请重新读取。`;
      }
    }
    const allAnnotations = Array.isArray(detail.annotations) ? detail.annotations.filter(value => value && typeof value === 'object') : [];
    const annotations = allAnnotations.filter(value => !commentBoolean(value.was_cancelled) && !commentBoolean(value.is_draft));
    const annotation = commentLatest(annotations, true);
    const reviewer = commentLatest(Array.isArray(detail.reviews) ? detail.reviews : []);
    const annotatorName = commentUserName(annotation?.completed_by, users, annotation?.created_username);
    const reviewerName = commentUserName(reviewer?.created_by, users, reviewer?.created_username);
    const feedback = detail.feedback;
    const reviewText = commentText(reviewer?.comment || (feedback && typeof feedback === 'object' ? feedback.text ?? feedback.comment : feedback));
    const file = commentFileName(detail, currentOrigin) || commentFileName(raw, currentOrigin);
    const shared = { 项目ID: projectId, 任务ID: taskId, 文件名称: file, 任务页面链接: pageUrl, 标注员: annotatorName, 标注员ID: commentReferenceId(annotation?.completed_by), 审核员: reviewerName };
    const taskComments = validComments.map(value => {
      const linked = value.annotation == null ? annotation : allAnnotations.find(item => commentReferenceId(item.id) === commentReferenceId(value.annotation));
      return {
      ...shared,
      标注员: commentUserName(linked?.completed_by, users, linked?.created_username),
      标注员ID: commentReferenceId(linked?.completed_by),
      评论ID: value.id ?? '',
      评论文字: commentText(value.text),
      评论图片: commentImages(value.images, currentOrigin),
      评论人: commentUserName(value.created_by, users, value.created_username),
      评论时间: commentText(value.created_at),
      修改时间: commentText(value.updated_at),
      是否已解决: commentBoolean(value.is_resolved) ? '是' : '否',
      标注ID: value.annotation && typeof value.annotation === 'object' ? value.annotation.id ?? commentText(value.annotation) : value.annotation ?? '',
      };
    });
    const summary = {
      ...shared,
      最新审核评论: reviewText,
      任务状态: commentText(detail.state ?? raw.state),
      最新评论文字: commentText(validComments.at(-1)?.text),
      全部评论文字: validComments.map(value => commentText(value.text)).join('\n\n'),
      评论条数: commentFailure ? null : validComments.length,
      评论读取状态: commentFailure ? `${commentFailure}${validComments.length ? `；已保留 ${validComments.length} 条部分评论` : ''}` : '成功',
      详情读取状态: detailFailure || '成功',
    };
    const failure = detailFailure || commentFailure ? { 项目ID: projectId, 任务ID: taskId, 说明: [detailFailure, commentFailure].filter(Boolean).join('；') } : null;
    return { summary, comments: taskComments, failure };
  }

  for (const projectId of projects) {
    commentCheckAbort(signal);
    progress('tasks', projectId, 0, 0, `正在读取项目 ${projectId} 的${onlyCommented ? '评论数大于 0 的' : '全部'}任务`);
    let tasks = [];
    try {
      const options = {
        requestJSON, origin: currentOrigin, signal, kind: '任务',
        onPage: page => progress('tasks', projectId, page.count, page.total ?? page.count, `项目 ${projectId}：已筛选 ${page.count} 个${onlyCommented ? '有评论的' : ''}任务`),
      };
      tasks = onlyCommented ? await commentFilteredTasks(projectId, options) : await fetchPagedRows(`${currentOrigin}/api/tasks/?project=${encodeURIComponent(projectId)}&page_size=200`, options);
    } catch (error) {
      commentCheckAbort(signal, error);
      tasks = error.partialRows || [];
      failures.push({ 项目ID: projectId, 任务ID: '', 说明: `任务列表读取失败：${commentMessage(error)}` });
    }
    const validTasks = [];
    for (const task of tasks) {
      const id = commentPositiveId(task.id);
      const listedProject = task.project_id ?? task.project;
      if (!id || commentReferenceId(listedProject) !== projectId || (task.project != null && commentReferenceId(task.project) !== projectId)) {
        failures.push({ 项目ID: projectId, 任务ID: commentText(task.id), 说明: !id ? '任务列表包含无效的任务 ID，必须是正整数' : '任务列表的项目 ID 与请求不一致' });
      } else if (onlyCommented && task.comment_count != null && Number(task.comment_count) === 0) {
        failures.push({ 项目ID: projectId, 任务ID: id, 说明: '筛选接口返回了零评论任务，已跳过详情读取，请重新筛选核对。' });
      } else validTasks.push(task);
    }
    let cursor = 0, done = 0;
    const result = new Array(validTasks.length);
    async function worker() {
      while (cursor < validTasks.length) {
        commentCheckAbort(signal);
        const index = cursor++;
        const item = await readTask(validTasks[index], projectId);
        commentCheckAbort(signal);
        result[index] = item;
        done++;
        commentCount += item.comments.length;
        progress('task', projectId, done, validTasks.length, `项目 ${projectId}：已读取 ${done} / ${validTasks.length} 个任务，已收集 ${commentCount} 条评论`);
      }
    }
    await Promise.all(Array.from({ length: Math.min(workers, validTasks.length) }, () => worker()));
    commentCheckAbort(signal);
    for (const item of result) {
      summaries.push(item.summary);
      comments.push(...item.comments);
      if (item.failure) failures.push(item.failure);
    }
    progress('project', projectId, done, validTasks.length, `项目 ${projectId} 读取结束：${done} 个任务`);
  }
  comments.sort((a, b) => commentTime(a.评论时间) - commentTime(b.评论时间) || commentCompareId(a.评论ID, b.评论ID) || projects.indexOf(a.项目ID) - projects.indexOf(b.项目ID) || commentCompareId(a.任务ID, b.任务ID));
  const complete = failures.length === 0;
  progress('complete', '', summaries.length, summaries.length, complete ? '全部项目评论读取完成' : '读取结束，存在未完整读取的数据');
  return { projects, summaries, comments, failures, warnings, complete, selection: onlyCommented ? 'comment_count>0' : 'all-tasks' };
}

const COMMENT_GROUP_HEADERS = ['项目ID', '标注员', '涉及任务数量', '合并评论'];

function groupText(value) { return String(value ?? ''); }
function groupProjectContext(projectRows, id) {
  const row = projectRows.find(row => groupText(row.project_id) === groupText(id)) || {};
  const name = groupText(row.project_name).trim() || `项目 ${id}`;
  return { project_name: name, workspace_name: groupText(row.workspace_name).trim() || name };
}
function groupName(row) { return groupText(row.标注员).replace(/\s+/g, ' ').trim(); }
function groupAccountId(row) {
  const value = groupText(row.标注员ID || (/^[1-9]\d*$/.test(groupName(row)) ? groupName(row) : ''));
  return /^[1-9]\d*$/.test(value) ? value : '';
}
function groupPerson(row, aliases = new Map()) {
  const name = groupName(row);
  const matches = aliases.get(JSON.stringify([groupText(row.项目ID), name]));
  const id = groupAccountId(row) || (matches?.size === 1 ? [...matches][0] : '');
  if (id) return { name: !name || name === '未识别人员' || /^[1-9]\d*$/.test(name) ? `用户ID ${id}` : name, id, key: `id:${id}`, unknown: false };
  if (!name || name === '未识别人员') return { name: `未识别人员（任务 ${row.任务ID}）`, id: '', key: `unknown:${row.任务ID}`, unknown: true };
  if (matches?.size > 1) return { name: `${name}（任务 ${row.任务ID}，ID待核对）`, id: '', key: `ambiguous:${row.任务ID}:${name}`, unknown: true };
  return { name, id: '', key: `name:${name}`, unknown: false };
}
function groupTime(row) { return Date.parse(row.评论时间 || '') || 0; }
function compareComments(a, b) {
  return groupTime(a) - groupTime(b) || groupText(a.评论ID).localeCompare(groupText(b.评论ID), 'en', { numeric: true }) || groupText(a.任务ID).localeCompare(groupText(b.任务ID), 'en', { numeric: true });
}
function taskProblem(row) {
  return ['评论读取状态', '详情读取状态'].some(key => row[key] && row[key] !== '成功');
}
function commentBlock(row) {
  return groupText(row.评论文字);
}
function mergedTaskComments(rows) {
  const tasks=new Map();
  for(const row of rows){const id=groupText(row.任务ID);if(!tasks.has(id))tasks.set(id,[]);tasks.get(id).push(row);}
  return [...tasks].sort(([a],[b])=>a.localeCompare(b,'en',{numeric:true})).map(([id,comments])=>{
    const url=comments.find(row=>row.任务页面链接)?.任务页面链接;
    const text=[...comments].sort(compareComments).map(commentBlock).filter(value=>value.trim());
    return [`任务ID：${id}`,url && `任务链接：${url}`,...text.map((value,index)=>`${index+1}. ${value}`)].filter(Boolean).join('\n');
  }).join('\n\n');
}

function groupProjectComments(output, projectRows = []) {
  const groups = new Map();
  const aliases = new Map();
  for (const row of [...output.summaries, ...output.comments]) {
    const id = groupAccountId(row), name = groupName(row);
    if (!id || !name || name === '未识别人员') continue;
    const key = JSON.stringify([groupText(row.项目ID), name]);
    if (!aliases.has(key)) aliases.set(key, new Set());
    aliases.get(key).add(id);
  }
  const summaries = new Map(output.summaries.map(row => [JSON.stringify([groupText(row.项目ID), groupText(row.任务ID)]), row]));
  function ensure(row) {
    const person = groupPerson(row, aliases);
    const key = JSON.stringify([groupText(row.项目ID), person.key]);
    if (!groups.has(key)) {
      groups.set(key, { project_id: groupText(row.项目ID), ...groupProjectContext(projectRows, row.项目ID), annotator: person.name, annotator_id: person.id, tasks: new Set(), urls: new Set(), comments: [], incomplete: person.unknown });
    }
    const group = groups.get(key);
    if (/^用户ID \d+$/.test(group.annotator) && !/^用户ID \d+$/.test(person.name)) group.annotator = person.name;
    group.tasks.add(groupText(row.任务ID));
    if (row.任务页面链接) group.urls.add(groupText(row.任务页面链接));
    const summary = summaries.get(JSON.stringify([groupText(row.项目ID), groupText(row.任务ID)]));
    if (summary && taskProblem(summary)) group.incomplete = true;
    return group;
  }
  for (const row of output.summaries) ensure(row);
  for (const row of output.comments) ensure(row).comments.push(row);
  const displayCounts = new Map();
  for (const group of groups.values()) {
    const key = JSON.stringify([group.project_id, group.annotator]);
    displayCounts.set(key, (displayCounts.get(key) || 0) + 1);
  }
  const projectOrder = new Map(output.projects.map((value, index) => [groupText(value), index]));
  return [...groups.values()].map(group => ({
    project_id: group.project_id, project_name: group.project_name, workspace_name: group.workspace_name, annotator_id: group.annotator_id,
    annotator: displayCounts.get(JSON.stringify([group.project_id, group.annotator])) > 1 && group.annotator_id ? `${group.annotator}（ID ${group.annotator_id}）` : group.annotator,
    task_count: group.tasks.size, comment_count: group.comments.length,
    merged_comments: mergedTaskComments(group.comments),
    task_urls: [...group.urls].join('\n'), status: group.incomplete ? '待核对（姓名或读取不完整）' : '已读取',
  })).sort((a, b) => (projectOrder.get(a.project_id) ?? Infinity) - (projectOrder.get(b.project_id) ?? Infinity) || a.annotator.localeCompare(b.annotator, 'zh-CN'));
}

function commentForwardText(group) {
  const warning=group.status && group.status!=='已读取'?`【${group.status}】\n`:'';
  return `${warning}项目ID：${group.project_id}\n标注员：${group.annotator}\n涉及任务数量：${group.task_count}\n\n${group.merged_comments || '（暂无评论内容，请核对读取结果）'}`;
}

// Excel limits a cell to 32,767 characters. Keep room for labels and never split a surrogate pair.
function commentCellParts(value) {
  if (typeof value !== 'string') return [value];
  const parts = [];
  for (let start = 0; start < value.length;) {
    let end = Math.min(start + 30000, value.length);
    if (end < value.length && /[\ud800-\udbff]/.test(value[end - 1])) end--;
    parts.push(value.slice(start, end));
    start = end;
  }
  return parts.length ? parts : [''];
}

function commentGroupTable(groups) {
  const rows = [];
  for (const group of groups) {
    const content = commentCellParts(group.merged_comments);
    for (let index = 0; index < content.length; index++) rows.push([
      group.project_id, group.annotator, index ? null : group.task_count, content[index],
    ]);
  }
  return { headers: COMMENT_GROUP_HEADERS.slice(), rows };
}

function detailRows(records, headers) {
  return records.flatMap(record => {
    const parts = headers.map(key => commentCellParts(record[key] ?? ''));
    const count = Math.max(...parts.map(value => value.length));
    return Array.from({ length: count }, (_, index) => parts.map(value => value.length > 1 ? value[index] ?? '' : value[0]));
  });
}

function commentProjectSheets(output, projectRows = []) {
  const groups = groupProjectComments(output, projectRows);
  const sheets = [];
  for (const project of output.projects) {
    const id = groupText(project);
    sheets.push({ name: `项目${id}_标注员汇总`, ...commentGroupTable(groups.filter(row => row.project_id === id)), widths: [14, 22, 18, 100] });
  }
  const notes = [
    ...output.failures.map(row => [row.项目ID || '', row.任务ID || '', row.说明 || '读取失败']),
    ...output.warnings.map(row => ['', '', typeof row === 'string' ? row : row.message || row.说明 || '用户姓名读取不完整']),
    ...groups.filter(row => row.status !== '已读取').map(row => [row.project_id, '', `${row.annotator}：${row.status}`]),
  ];
  if(output.complete===false&&!notes.length)notes.push(['','','本次读取不完整，请重新读取核对。']);
  if(notes.length)sheets.push({ name: '读取状态', headers: ['项目ID', '任务ID', '说明'], rows: detailRows(notes.map(row=>({项目ID:row[0],任务ID:row[1],说明:row[2]})), ['项目ID','任务ID','说明']), widths: [16,16,100] });
  return sheets;
}

return {parseProjectIds, fetchPagedRows, collectCommentProjects, groupProjectComments, commentForwardText, commentGroupTable, commentProjectSheets};
})();
function mountReviewTools(container, callbacks = {}) {
  if (!container) return;
  const host = document.createElement('div');
  host.id = 'i360-region-pass-host';
  container.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const css = document.createElement('style');
  css.textContent = `
    :host{all:initial;font:14px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#1c2c3b}
    *{box-sizing:border-box}[hidden]{display:none!important}button,input,textarea{font:inherit}button{cursor:pointer}
    button{border:1px solid #ced8df;background:#fff;color:#244354;border-radius:8px;padding:8px 13px}button:hover{background:#edf5f5}
    button:disabled{opacity:.45;cursor:default}.primary{background:#2864e8;color:#fff;border-color:#2864e8}.primary:hover{background:#1f54cb}
    #launcher{position:fixed;right:22px;bottom:156px;z-index:2147483600;box-shadow:0 3px 16px #16362e33;border-color:#2864e8;color:#2864e8;font-weight:600}
    #backdrop{position:fixed;inset:0;background:#13293466;z-index:2147483601;display:grid;place-items:center;padding:20px}
    #panel{width:min(1160px,96vw);height:min(900px,94vh);background:#f7fafb;border-radius:16px;box-shadow:0 18px 90px #0d273644;display:flex;flex-direction:column;overflow:hidden}
    header{padding:20px 24px 14px;display:flex;align-items:flex-start;gap:16px;background:#fff;border-bottom:1px solid #dfe8eb}h1{font-size:20px;line-height:1.4;margin:0 0 4px;font-weight:650}header p{margin:0;color:#61727e;font-size:13px}#close{margin-left:auto;padding:4px 12px;font-size:20px}
    main{padding:18px 24px 24px;overflow:auto;flex:1}label{display:block;font-weight:600;margin-bottom:7px}.hint{font-size:12px;color:#647783;margin:7px 0}
    textarea{display:block;width:100%;height:70px;resize:vertical;min-height:55px;border:1px solid #c7d5dc;border-radius:9px;padding:10px;background:#fff;color:#223947}
    textarea:focus,input:focus,button:focus-visible,summary:focus-visible{outline:2px solid #6a93ed;outline-offset:2px}.toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:9px;margin:12px 0}.date{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:400;margin:0}.date input{border:1px solid #c7d5dc;border-radius:7px;padding:7px 9px;background:#fff;color:#223947}
    #status{white-space:pre-line;color:#4c6574;min-height:24px;font-size:13px}progress{width:100%;height:7px;accent-color:#2864e8;display:block;margin:5px 0 14px}
    .projectbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:12px 0 8px}.projectbar strong{margin-right:auto}.projectbar button{padding:5px 9px;font-size:12px}
    #projects{border:1px solid #d8e2e6;border-radius:10px;background:#fff;max-height:240px;overflow:auto}.project{display:flex;align-items:center;gap:9px;padding:10px 13px;border-bottom:1px solid #edf1f3}.project:last-child{border-bottom:0}.project:hover{background:#f6f9ff}.project input{accent-color:#2864e8}.project-title{font-weight:600;min-width:0;overflow-wrap:anywhere}.project-id{color:#7b8b95;font-size:12px;margin-left:auto;font-variant-numeric:tabular-nums}
    #metrics{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin:15px 0}.metric{border:1px solid #dce6e9;border-radius:10px;background:#fff;padding:12px 14px}.metric span{display:block;color:#6c7e89;font-size:12px}.metric strong{display:block;font-size:23px;margin-top:4px;font-variant-numeric:tabular-nums;color:#164a43}
    .resultbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:16px 0 10px}.resultbar strong{margin-right:auto}.tablewrap{border:1px solid #d8e2e6;border-radius:10px;overflow:auto;background:#fff;max-height:340px}table{border-collapse:collapse;width:100%;font-size:13px}th{position:sticky;top:0;background:#edf4f4;font-weight:600;color:#435e68}th,td{text-align:left;padding:9px 12px;border-bottom:1px solid #e6edef;white-space:nowrap}tbody tr:last-child td{border-bottom:0}td:not(:first-child){font-variant-numeric:tabular-nums}
    .warning{background:#fff5e5;color:#8b5716;border:1px solid #f0d7a8;border-radius:8px;padding:10px 12px;margin:12px 0;font-size:13px}details{font-size:13px;margin-top:12px}summary{cursor:pointer;color:#3d6677}.detailsbody{margin-top:8px;max-height:200px;overflow:auto;white-space:pre-wrap;word-break:break-word}
    #rules{color:#657b87;font-size:12px;border-top:1px solid #dce6e9;padding-top:12px;margin-top:17px}#rules p{margin:4px 0}
    @media(max-width:750px){main{padding:14px}header{padding:16px}#backdrop{padding:8px}#metrics{grid-template-columns:repeat(2,1fr)}.project-id{margin-left:0}.date{width:100%}}
  `;
  root.append(css);
  const layout = document.createElement('div');
  layout.innerHTML = `
    <button id="launcher" type="button">通过率 / 评论导出</button>
    <div id="backdrop" hidden><section id="panel" role="dialog" aria-modal="true" aria-labelledby="title">
      <header><div><h1 id="title">项目通过率与全部评论</h1><p>通过率按历史记录统计 · 评论按项目和标注员合并导出</p></div><button id="close" type="button" aria-label="收起统计面板">×</button></header>
      <main>
        <div id="projectControls" hidden>
        <label for="projectIds">1. 选择项目包</label>
        <textarea id="projectIds" spellcheck="false" placeholder="留空将读取当前页面显示的项目卡片；也可手动输入多个项目 ID，用空格、换行或逗号分隔"></textarea>
        <div class="toolbar"><button id="loadProjects" type="button">读取当前页面项目</button><button id="selectAll" type="button">全选项目</button><button id="clearAll" type="button">清除选择</button><span id="selectedCount" class="hint">已选 0 个项目</span></div>
        <div class="projectbar"><strong>项目列表</strong><span id="projectHint" class="hint">留空后读取当前页面项目包</span></div>
        <div id="projects" aria-live="polite"></div>
        </div>
        <div id="historyControls" class="toolbar"><label class="date">开始日期 <input id="startDate" type="date"></label><label class="date">结束日期 <input id="endDate" type="date"></label><button id="start" class="primary" type="button" disabled>读取历史通过率</button></div>
        <div id="commentControls" class="toolbar"><button id="commentStart" class="primary" type="button" disabled>读取全部评论</button><span class="hint">按项目、标注员合并</span></div>
        <div class="toolbar" id="readControls"><button id="cancel" type="button" disabled>停止当前读取</button></div>
        <p id="commentHint" class="hint">先筛选评论数大于 0 的任务，再读取全部时间评论，不受上方日期限制；同一项目内按标注员合并，不同项目分表。可直接读取评论，无须先统计通过率。</p>
        <div id="status" role="status" aria-live="polite">先读取当前页面项目，勾选后统计通过率或读取评论。</div><progress id="progress" max="1" value="0" hidden></progress>
        <section id="results" hidden>
          <div id="metrics"></div><div id="warning" class="warning" hidden></div>
          <div class="resultbar"><strong>2. 项目所属 / 标注员汇总</strong><button id="copy" type="button">复制汇总表</button><button id="csv" type="button">导出汇总 CSV</button><button id="excel" class="primary" type="button">导出完整 Excel</button></div>
          <div class="tablewrap"><table><thead><tr><th>项目所属</th><th>姓名</th><th>标注提交总数</th><th>标注通过总量</th><th>标注被驳回总量</th><th>标注准确率</th><th>Regions数量</th></tr></thead><tbody id="body"></tbody></table></div>
          <details id="notes"><summary>历史记录与待核对说明</summary><div class="detailsbody" id="details"></div></details>
        </section>
        <section id="commentResults" hidden>
          <div class="resultbar"><strong>评论 · 按项目与标注员汇总</strong><button id="commentCsv" type="button">导出合并评论 CSV</button><button id="commentExcel" class="primary" type="button">导出评论 Excel</button></div>
          <p id="commentSummary" class="hint"></p><div id="commentWarning" class="warning" hidden></div>
          <p class="hint">导出仅四列；每个任务附一次任务链接，文字评论逐条编号。图片及图片链接不展示，纯图片任务保留任务 ID 和任务链接。点击“复制此人评论”可直接转发，超长内容续行，任务数量只在首行显示。</p>
          <div class="tablewrap"><table id="commentTable"><thead><tr><th>项目ID</th><th>标注员</th><th>涉及任务数量</th><th>合并评论</th></tr></thead><tbody id="commentBody"></tbody></table></div>
          <details><summary>评论读取说明</summary><div id="commentDetails" class="detailsbody"></div></details>
        </section>
        <div id="rules"><p>通过率 = 数据统计的标注通过总量 ÷（标注通过总量 + 标注被驳回总量）。不额外计入申诉通过量。</p><p>直接按所选项目和日期查询平台“数据统计”的标注信息，包含首尾日期；不再逐条读取任务历史。平台被审核总量与通过+驳回不一致时，保留原值并标记待核对。</p><p>项目所属优先工作区名称，缺失时用项目名称；同一所属、同一账号合并，不同所属分别统计。标注提交总数不含返修和返工；Regions数量按相同项目、日期读取，缺失值显示待核对。</p><p>评论 Excel 每个项目一张四列表：项目ID、标注员、涉及任务数量、合并评论；同一任务只显示一次任务ID与任务链接，文字逐条编号。已解决评论保留，图片及图片链接不展示，读取异常另附“读取状态”。优先按标注员账号 ID 合并，归属不明的按任务分开标记待核对。</p><p>两项读取均完成后，“导出完整 Excel”同时包含通过率和评论。长评论分行保留。</p></div>
      </main>
    </section></div>`;
  root.append(layout);
  const $ = id => root.getElementById(id);
  $('launcher').hidden = true; $('backdrop').hidden = false; $('panel').removeAttribute('role'); $('panel').removeAttribute('aria-modal');
  css.textContent += `:host{display:block;min-width:0}#launcher,#panel>header{display:none}#backdrop{position:static;display:block;background:transparent;padding:0}#panel{width:100%;height:auto;overflow:visible;background:transparent;border-radius:0;box-shadow:none}main{padding:0;overflow:visible}#metrics{grid-template-columns:repeat(3,minmax(0,1fr))}.metric strong{font-size:21px}.tablewrap{max-height:410px}#readControls{margin:0}#cancel:disabled{display:none}#rules{margin-top:16px}#rules p{margin:5px 0}:host([data-view="comments"]) #historyControls,:host([data-view="comments"]) #results,:host([data-view="history"]) #commentControls,:host([data-view="history"]) #commentHint,:host([data-view="history"]) #commentResults{display:none!important}@media(max-width:650px){.date{width:auto}.toolbar{gap:7px}#metrics{grid-template-columns:repeat(2,1fr)}}`;
  host.dataset.view = 'history';
  css.textContent += `#commentTable{table-layout:fixed;min-width:480px}#commentTable th:nth-child(1){width:70px}#commentTable th:nth-child(2){width:115px}#commentTable th:nth-child(3){width:90px}#commentTable td{vertical-align:top;white-space:normal;overflow-wrap:anywhere}#commentTable .comment-text{margin:0;font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;line-height:1.7}#commentTable .comment-copy{display:block;margin-top:7px;font-size:12px;padding:4px 7px}#commentTable .comment-review{display:block;font-size:12px;color:#a16207;margin-top:5px}`;
  let result = null, commentResult = null, commentGroups = [], controller = null, working = false, externalBusy = false, scopeRevision = 0, scopeKey = '', copyTimer = 0, projectRows = [], contextCache = null;
  const setStatus = message => { $('status').textContent = message; callbacks.onStatus?.(message); };
  const percent = value => typeof value === 'number' ? `${(value * 100).toFixed(2)}%` : '—';
  const cellValue = value => value === null || value === undefined ? '待核对' : String(value);
  const today = new Date();
  const isoDate = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  $('startDate').value = isoDate(monthStart); $('endDate').value = isoDate(today);
  function requestJSON(url, { signal } = {}) {
    return fetch(url, { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store', signal }).then(async response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}：读取失败`);
      const type = response.headers.get('content-type');
      if (type && !/\bjson\b/i.test(type)) throw new Error('接口返回的不是 JSON，请确认登录状态');
      return response.json();
    });
  }
  async function ensureProjectContexts(ids, signal) {
    const key = JSON.stringify(ids);
    if (!contextCache || contextCache.key !== key) {
      const rows = await Core.loadProjectContexts(ids, {requestJSON, origin: location.origin, signal, projectRows});
      if (signal.aborted) throw new DOMException('已停止读取', 'AbortError');
      contextCache = {key, rows};
    }
    return contextCache.rows;
  }
  function selectedIds() { return [...$('projects').querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value); }
  function updateSelection() {
    const ids = selectedIds(); $('selectedCount').textContent = `已选 ${ids.length} 个项目`;
    $('start').disabled = $('commentStart').disabled = !ids.length || working || externalBusy;
  }
  function renderProjects() {
    $('projects').replaceChildren();
    for (const project of projectRows) {
      const label = document.createElement('label'); label.className = 'project';
      const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.value = project.project_id; checkbox.checked = true;
      const title = document.createElement('span'); title.className = 'project-title'; title.textContent = project.project_name || `项目 ${project.project_id}`;
      const id = document.createElement('span'); id.className = 'project-id'; id.textContent = `ID ${project.project_id}`;
      label.append(checkbox, title, id); $('projects').append(label);
      checkbox.addEventListener('change', () => { invalidate(); updateSelection(); });
    }
    $('projectHint').textContent = projectRows.length ? `共 ${projectRows.length} 个项目` : '没有找到项目';
    updateSelection();
  }
  for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, event => event.stopPropagation());
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); callbacks.onClose?.(); }
  });
  function invalidateHistory() { result = null; $('results').hidden = true; callbacks.onChange?.(); }
  function invalidateComments() { commentResult = null; commentGroups = []; $('commentResults').hidden = true; callbacks.onChange?.(); }
  function invalidate() { contextCache = null; invalidateHistory(); invalidateComments(); if (!working) setStatus('项目已更新，请重新读取。'); }
  $('projectIds').addEventListener('input', () => { invalidate(); projectRows = []; renderProjects(); });
  for (const id of ['startDate', 'endDate']) $(id).addEventListener('change', () => { invalidateHistory(); if (!working) setStatus('历史日期已更新，请重新统计通过率；已读取评论仍为全部时间。'); });
  function busy(value) {
    working = value;
    for (const id of ['projectIds', 'loadProjects', 'selectAll', 'clearAll', 'startDate', 'endDate']) $(id).disabled = value || externalBusy;
    for (const input of $('projects').querySelectorAll('input')) input.disabled = value;
    $('cancel').disabled = !controller; $('progress').hidden = !value; updateSelection();
    callbacks.onBusy?.(value);
  }
  $('loadProjects').addEventListener('click', async () => {
    if (working || externalBusy) return;
    invalidate();
    const input = $('projectIds').value.trim();
    busy(true); setStatus(input ? '正在读取项目…' : '正在读取当前页面项目…');
    try {
      if (!input) {
        projectRows = Core.extractCurrentProjectCards(document, location.href);
        if (!projectRows.length) throw new Error('当前页面未找到项目包，请输入项目 ID。');
        $('projectIds').value = projectRows.map(project => project.project_id).join(',');
        renderProjects();
        setStatus(`已读取当前页面 ${projectRows.length} 个项目，请勾选后统计。`);
      } else {
        const ids = Core.parseProjectIds(input);
        setStatus(`正在读取 ${ids.length} 个项目…`);
        const rows = await Core.fetchHistoryPaged(`${location.origin}/api/projects/?ids=${ids.join(',')}&page_size=100`, { requestJSON, origin: location.origin, kind: '项目' });
        const map = new Map(rows.map(row => [String(row.id), { project_id: String(row.id), project_name: String(row.title ?? row.name ?? '') }]));
        projectRows = ids.map(id => map.get(id) || { project_id: id, project_name: '' }); renderProjects();
        setStatus(`已读取 ${projectRows.length} 个项目，请勾选后统计。`);
      }
    } catch (error) { projectRows = []; renderProjects(); setStatus(`项目读取失败：${error.message}`); }
    finally { busy(false); }
  });
  $('selectAll').addEventListener('click', () => { for (const input of $('projects').querySelectorAll('input[type="checkbox"]')) input.checked = true; invalidate(); updateSelection(); });
  $('clearAll').addEventListener('click', () => { for (const input of $('projects').querySelectorAll('input[type="checkbox"]')) input.checked = false; invalidate(); updateSelection(); });
  $('cancel').addEventListener('click', () => controller?.abort());
  $('start').addEventListener('click', async () => {
    if (working || externalBusy) return;
    const ids = selectedIds();
    if (!ids.length) { setStatus('请先读取并勾选至少一个项目。'); return; }
    if ($('startDate').value && $('endDate').value && $('startDate').value > $('endDate').value) { setStatus('开始日期不能晚于结束日期。'); return; }
    invalidateHistory(); controller = new AbortController(); const signal = controller.signal, revision = scopeRevision; busy(true); $('progress').hidden = false; $('progress').removeAttribute('value');
    setStatus(`正在按项目和日期查询 ${ids.length} 个项目的数据统计…`);
    try {
      const contexts = await ensureProjectContexts(ids, signal);
      result = await Core.collectProjectStatistics(ids, { requestJSON, origin: location.origin, signal, projectRows: contexts, start: $('startDate').value, end: $('endDate').value, onProgress: info => setStatus(`正在读取数据统计：${info.done} / ${info.total} 条人员项目汇总…`) });
      if (signal.aborted || revision !== scopeRevision) throw new Error('项目选择已更新');
      render(); setStatus(result.complete ? `统计完成：${result.rows.length} 条人员项目汇总，共 ${result.totals.total_count} 次通过与驳回。` : `读取结束：有 ${result.failures.length + result.issues.length} 条待核对说明。`);
    } catch (error) { invalidateHistory(); setStatus(signal.aborted ? '已停止，本次没有生成统计结果。' : `统计失败：${error.message}`); }
    finally { controller = null; busy(false); }
  });
  $('commentStart').addEventListener('click', async () => {
    if (working || externalBusy) return;
    const ids = selectedIds();
    if (!ids.length) { setStatus('请先读取并勾选至少一个项目。'); return; }
    invalidateComments(); controller = new AbortController(); const signal = controller.signal, revision = scopeRevision; busy(true); $('progress').removeAttribute('value');
    setStatus(`正在读取 ${ids.length} 个项目的全部评论…`);
    try {
      const contexts = await ensureProjectContexts(ids, signal);
      commentResult = await Comments.collectCommentProjects(ids, { requestJSON, origin: location.origin, signal, onlyCommented: true, onProgress: info => {
        setStatus(info.message);
        if (info.phase === 'task' && info.total) { $('progress').max = info.total; $('progress').value = info.done; }
        else if (info.phase !== 'complete') $('progress').removeAttribute('value');
      } });
      if (signal.aborted || revision !== scopeRevision) throw new Error('项目选择已更新');
      commentGroups = Comments.groupProjectComments(commentResult, contexts);
      renderComments();
      setStatus(`${commentResult.complete ? '评论读取完成' : '评论读取结束（部分待核对）'}：${commentResult.projects.length} 个项目，${commentResult.comments.length} 条评论，${commentGroups.length} 组标注员。`);
    } catch (error) {
      invalidateComments(); setStatus(signal.aborted ? '已停止，本次没有生成评论结果。' : `评论读取失败：${error.message}`);
    } finally { controller = null; busy(false); }
  });
  function commentsNeedReview() { return !commentResult.complete || !!commentResult.warnings.length || commentGroups.some(row => row.status !== '已读取'); }
  function renderComments() {
    $('commentResults').hidden = false; $('commentBody').replaceChildren();
    $('commentSummary').textContent = `${commentResult.projects.length} 个项目 · ${commentResult.summaries.length} 个有评论的任务 · ${commentGroups.length} 组标注员 · ${commentResult.comments.length} 条评论（全部时间）。${commentGroups.length > 200 ? '页面显示前 200 组，导出包含全部。' : ''}`;
    for (const person of commentGroups.slice(0, 200)) {
      const tr = document.createElement('tr');
      const project=document.createElement('td');project.textContent=person.project_id;project.title=`${person.workspace_name} / ${person.project_name}`;
      const annotator=document.createElement('td'),name=document.createElement('span'),copy=document.createElement('button');
      name.dataset.commentAnnotator='';name.textContent=person.annotator;
      copy.type='button';copy.className='comment-copy';copy.dataset.commentCopy=person.project_id;copy.textContent='复制此人评论';copy.setAttribute('aria-label',`复制${person.annotator}的评论（项目 ${person.project_id}）`);
      copy.addEventListener('click',async()=>{try{const text=Comments.commentForwardText(person);if(typeof GM_setClipboard==='function')GM_setClipboard(text,'text');else await navigator.clipboard.writeText(text);setStatus(`已复制项目 ${person.project_id} / ${person.annotator} 的评论，可直接发送。`);}catch{setStatus('复制失败，请导出评论 Excel 后复制“合并评论”内容。');}});
      annotator.append(name,copy);
      if(person.status!=='已读取'){const review=document.createElement('span');review.className='comment-review';review.textContent='待核对';annotator.append(review);}
      const count=document.createElement('td');count.textContent=person.task_count;
      const content=document.createElement('td'),text=document.createElement('pre');text.className='comment-text';
      const taskLinks=new Set(person.task_urls.split('\n'));
      for(const [index,line] of (person.merged_comments || '（暂无评论内容，请核对读取结果）').split('\n').entries()){
        if(index)text.append(document.createTextNode('\n'));
        const url=line.startsWith('任务链接：')?line.slice('任务链接：'.length):'';
        if(taskLinks.has(url)&&/^https?:\/\/\S+$/.test(url)){
          const link=document.createElement('a');link.href=url;link.textContent='打开任务';link.title=url;link.target='_blank';link.rel='noopener noreferrer';link.dataset.commentTaskLink='';
          text.append(document.createTextNode('任务链接：'),link);
        }else text.append(document.createTextNode(line));
      }
      content.append(text);
      tr.append(project,annotator,count,content);
      $('commentBody').append(tr);
    }
    $('commentWarning').hidden = !commentsNeedReview();
    $('commentWarning').textContent = '部分读取或姓名归属待核对；评论数为已成功读取的数量。导出保留已读评论及失败原因。';
    const notes = [
      ...commentResult.failures.map(row => `项目 ${row.项目ID}${row.任务ID ? ` / 任务 ${row.任务ID}` : ''}：${row.说明}`),
      ...commentResult.warnings.map(row => typeof row === 'string' ? row : row.message || row.说明 || String(row)),
      ...commentGroups.filter(row => row.status !== '已读取').map(row => `项目 ${row.project_id} / ${row.annotator}：${row.status}`),
    ];
    $('commentDetails').textContent = notes.join('\n') || '已筛选评论数大于 0 的任务并读取全部评论（含已解决）；同项目同标注员合并，跨项目分别保留。';
  }
  function render() {
    $('results').hidden = false; $('metrics').replaceChildren(); $('body').replaceChildren();
    const metrics = [['选中项目', result.projects.length], ['标注提交总数', cellValue(result.totals.annotation_count)], ['标注通过总量', result.totals.pass_count], ['标注被驳回总量', result.totals.reject_count], ['标注准确率', percent(result.totals.pass_rate)], ['Regions数量', cellValue(result.totals.region_count)]];
    for (const [name, value] of metrics) { const box = document.createElement('div'); box.className = 'metric'; const label = document.createElement('span'), strong = document.createElement('strong'); label.textContent = name; strong.textContent = value; box.append(label, strong); $('metrics').append(box); }
    for (const row of summaryRows(true)) { const tr = document.createElement('tr'); for (const value of row) { const td = document.createElement('td'); td.textContent = cellValue(value); tr.append(td); } $('body').append(tr); }
    $('warning').hidden = result.complete; $('warning').textContent = '数据统计读取不完整或平台计数存在差异；当前结果仅含已读有效汇总，说明见下方和 Excel。';
    const lines = [...result.failures.map(item => `[读取失败] 项目 ${item.project_id}${item.task_id ? ` / 任务 ${item.task_id}` : ''}：${item.message}`), ...result.issues.map(item => `[待核对] ${item.message || item}`)];
    $('details').textContent = lines.join('\n') || '已按项目和日期读取平台数据统计全部汇总；没有逐条读取任务历史。无审核记录的通过率显示为“—”。'; $('notes').open = !result.complete || !!lines.length;
  }
  const summaryHeaders = ['项目所属', '姓名', '标注提交总数', '标注通过总量', '标注被驳回总量', '标注准确率', 'Regions数量'];
  const summaryRows = formatted => result.people.map(person => [person.workspace_name || person.project_name, person.annotator, person.annotation_count, person.pass_count, person.reject_count, formatted ? percent(person.pass_rate) : person.pass_rate, person.region_count]);
  function save(bytes, name, type) { const url = URL.createObjectURL(new Blob([bytes], { type })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; root.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000); }
  const dateStamp = () => new Date().toISOString().replace(/[-:]/g, '').slice(0, 15).replace('T', '_');
  $('copy').addEventListener('click', async () => { if (!result) return; const text = [summaryHeaders, ...summaryRows(true)].map(row => row.map(value => String(value ?? '').replace(/[\t\r\n]/g, ' ')).join('\t')).join('\n'); try { if (typeof GM_setClipboard === 'function') GM_setClipboard(text, 'text'); else await navigator.clipboard.writeText(text); $('copy').textContent = '已复制'; clearTimeout(copyTimer); copyTimer = setTimeout(() => { $('copy').textContent = '复制汇总表'; }, 1600); } catch { setStatus('复制失败，请导出 CSV 或 Excel。'); } });
  $('csv').addEventListener('click', () => { if (result) save(Core.toCSV(summaryHeaders, summaryRows(true)), `项目历史通过率_${dateStamp()}.csv`, 'text/csv;charset=utf-8'); });
  function exportSheets() {
    const sheets = [];
    if (result) {
    const projectHeaders = ['项目ID', '项目名称', '通过次数', '驳回次数', '审核次数', '通过率', '标注数量', 'Regions数量', '工作区名称'];
    const sourceHeaders = ['项目ID', '项目名称', '标注员ID', '标注员', '通过次数', '驳回次数', '通过+驳回', '通过率', '平台被审核总量', '说明', '标注数量', 'Regions数量', '工作区名称'];
    const issueRows = [['统计口径', '', '', '', '', `来源：数据统计/标注信息；通过率=标注通过总量÷（标注通过总量+标注被驳回总量），不计申诉通过；未逐条读取历史。标注数量=标注提交总数（不含返修和返工）；Regions=同范围区域数；缺失值不当0。项目所属优先工作区名称，缺失时用项目名称；同一所属同一账号合并，不同所属分别统计，准确率按合计通过÷合计（通过+驳回）。`], ['时间范围', '', '', '', '', `${$('startDate').value || '不限'} 至 ${$('endDate').value || '不限'}（含首尾日期）`], ...result.failures.map(item => ['读取失败', item.project_id, item.task_id, '', '', item.message]), ...result.issues.map(item => ['待核对', '', '', '', '', item.message || String(item)])];
    sheets.push(
      { name: '标注员通过率', headers: summaryHeaders, rows: summaryRows(false), percentColumns: [5] },
      { name: '项目汇总', headers: projectHeaders, rows: result.projects.map(project => [project.project_id, project.project_name, project.pass_count, project.reject_count, project.total_count, project.pass_rate, project.annotation_count, project.region_count, project.workspace_name]), percentColumns: [5] },
      { name: '数据统计明细', headers: sourceHeaders, rows: result.rows.map(row => [row.project_id, row.project_name, row.annotator_id, row.annotator, row.pass_count, row.reject_count, row.total_count, row.pass_rate, row.source_reviewed_total, row.note, row.annotation_count, row.region_count, row.workspace_name]), percentColumns: [7] },
      { name: '待核对与口径', headers: ['类型', '项目ID', '任务ID', '标注员', '结果', '说明'], rows: issueRows },
    );
    }
    if (commentResult) sheets.push(...Comments.commentProjectSheets(commentResult, contextCache?.rows || projectRows));
    return sheets;
  }
  $('excel').addEventListener('click', () => {
    if (!result) return;
    const sheets = exportSheets();
    try { save(Core.workbookBytes(sheets), `${commentResult ? '项目通过率与评论' : '项目历史通过率'}_${commentResult && commentsNeedReview() ? '待核对_' : ''}${dateStamp()}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); } catch (error) { setStatus(`导出失败：${error.message}`); }
  });
  $('commentCsv').addEventListener('click', () => {
    if (!commentResult) return;
    const table = Comments.commentGroupTable(commentGroups);
    save(Core.toCSV(table.headers, table.rows), `项目标注员评论_${commentsNeedReview() ? '待核对_' : ''}${dateStamp()}.csv`, 'text/csv;charset=utf-8');
  });
  $('commentExcel').addEventListener('click', () => {
    if (!commentResult) return;
    try { save(Core.workbookBytes(Comments.commentProjectSheets(commentResult, contextCache?.rows || projectRows)), `项目标注员评论_${commentsNeedReview() ? '待核对_' : ''}${dateStamp()}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); }
    catch (error) { setStatus(`评论导出失败：${error.message}`); }
  });
  return {
    setProjects(rows, context = '') {
      const key = JSON.stringify([context, rows.map(row => row.project_id)]);
      if (key !== scopeKey) { scopeKey = key; scopeRevision++; controller?.abort(); invalidate(); }
      projectRows = rows.map(row => ({ ...row })); renderProjects();
    },
    setView(mode) { host.dataset.view = mode === 'comments' ? 'comments' : 'history'; },
    setExternalBusy(value) { externalBusy = value; for (const id of ['startDate', 'endDate']) $(id).disabled = working || value; updateSelection(); },
    cancel() { controller?.abort(); },
    dispose() { controller?.abort(); clearTimeout(copyTimer); host.remove(); },
    isBusy() { return working; },
    hasData() { return !!(result || commentResult); },
    readState() { return { history: !!result, comments: !!commentResult, start: $('startDate').value, end: $('endDate').value }; },
    needsReview() { return !!(result && !result.complete || commentResult && commentsNeedReview()); },
    sheets: exportSheets,
  };
}

const Weekly = (() => {
const groupFields = ['business', 'staff', 'efficiency', 'delivery', 'notes'];
const groupId = value => typeof value === 'string' && /^group-[a-zA-Z0-9_-]+$/.test(value);
const memberId = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);

function validWeeklyGroups(value) {
  if (!Array.isArray(value)) return [];
  const ids = new Set(), members = new Set(), names = new Set();
  for (const group of value) {
    if (!groupId(group?.id) || ids.has(group.id) || typeof group.name !== 'string' || !group.name.trim() || group.name.length > 200 || names.has(group.name.trim())
        || !Array.isArray(group.members) || group.members.length < 2 || group.members.some(id => !memberId(id) || members.has(id))
        || new Set(group.members).size !== group.members.length || !groupFields.every(key => group[key] == null || typeof group[key] === 'string')) return [];
    ids.add(group.id);names.add(group.name.trim());for (const id of group.members) members.add(id);
  }
  return value;
}

function weeklyGroupsFor(boards, workspace, week) {
  const saved = boards.filter(b => b.workspace === workspace && b.week <= week && Array.isArray(b.groups) && validWeeklyGroups(b.groups).length === b.groups.length)
    .sort((a,b) => b.week.localeCompare(a.week) || b.collectedAt.localeCompare(a.collectedAt))[0];
  return (saved?.groups || []).map(group => ({...group, members:[...group.members]}));
}

function setWeeklyGroup(board, candidate) {
  if (!groupId(candidate?.id)) throw new Error('合并项目编号无效');
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
  const members = candidate.members;
  if (!Array.isArray(members) || new Set(members).size !== members.length || members.some(id => !memberId(id))) throw new Error('请选择至少两个不同项目包，成员不能重复');
  const groups = validWeeklyGroups(board.groups || []), existing = groups.find(g => g.id === candidate.id);
  const available = new Set(board.rows.map(row => row.id));
  if (members.some(id => !available.has(id) && !existing?.members.includes(id))) throw new Error('只能合并本周已读取的项目包');
  if (existing && members.length < 2) {
    // 编辑已有合并项时把成员取消勾选到不足两个：整组拆开，剩下的人回到单独统计，不再报「至少两个」。
    if (!members.length) throw new Error('至少保留一个成员；要整组拆开请点「拆开为单独项目」');
    const result = {...board, groups: groups.filter(g => g.id !== existing.id)};
    weeklyDisplayRows(result);
    return result;
  }
  if (members.length < 2) throw new Error('请选择至少两个不同项目包，成员不能重复');
  if (!name || name.length > 200) throw new Error('请填写 1 至 200 字的合并名称');
  if (groups.some(g => g.id !== candidate.id && g.name.trim() === name)) throw new Error('合并名称已使用，请换一个名称');
  const rows = board.rows.filter(row => members.includes(row.id));
  const metadata = Object.fromEntries(groupFields.map(key => {
    const common = !['staff','efficiency'].includes(key) && rows.length === members.length && rows.every(row => row[key] === rows[0]?.[key]) ? rows[0]?.[key] || '' : '';
    return [key,existing?.[key] ?? common];
  }));
  const group = {id:candidate.id,name,members:[...members],...metadata};
  // 勾选其他合并项里的成员时把它移到当前合并项；原合并项剩不足两个成员会自动拆开，剩下的成员恢复单独统计。
  const merged = groups.flatMap(g => {
    if (g.id === group.id) return [group];
    const left = g.members.filter(id => !members.includes(id));
    if (left.length === g.members.length) return [g];
    return left.length < 2 ? [] : [{...g, members: left}];
  });
  if (!existing) merged.push(group);
  const result = {...board, groups: merged};
  weeklyDisplayRows(result);
  return result;
}

function detachWeeklyMember(board, id, member) {
  const groups = validWeeklyGroups(board.groups || []), group = groups.find(g => g.id === id);
  if (!group) throw new Error('合并项不存在或已拆开');
  if (!group.members.includes(member)) throw new Error('该项目不在这个合并项里');
  const left = group.members.filter(item => item !== member);
  const result = {...board, groups: groups.flatMap(g => g.id !== id ? [g] : left.length < 2 ? [] : [{...g, members: left}])};
  weeklyDisplayRows(result);
  return result;
}

function removeWeeklyGroup(board, id) {
  return {...board,groups:validWeeklyGroups(board.groups || []).filter(group => group.id !== id)};
}

function weeklyDisplayRows(board, options) {
  const includeDormant = options?.includeDormant === true;
  const groups = validWeeklyGroups(board.groups || []), memberships = new Map(groups.flatMap(g => g.members.map(id => [id,g]))), seen = new Set(), result = [];
  const add = values => { const sum = values.reduce((a,b) => a+b,0);if (!Number.isSafeInteger(sum)) throw new Error('合并数量超出可准确统计的范围');return sum; };
  // 本周没有标注/更新/审核动静的项目默认不进周报，只在「本周未纳入」里列名；勾选「含本周无变化」才显示。
  const source = includeDormant ? board.rows : board.rows.filter(row => !row.dormant);
  for (const row of source) {
    const group = memberships.get(row.id);
    if (!group) {result.push({...row,key:row.id,grouped:false,members:[row.id],missing:[]});continue;}
    if (seen.has(group.id)) continue;seen.add(group.id);
    const rows = source.filter(r => group.members.includes(r.id)), missing = group.members.filter(id => !rows.some(row => row.id === id));
    if (!rows.length) continue; // 组内成员本周都没动静时不生成 0 行
    const total = add(rows.map(r => r.total)), done = add(rows.map(r => r.done)), carried = rows.some(r => r.carried);
    result.push({...group,key:group.id,grouped:true,total,done,carried,missing,
      net:missing.length || rows.some(r => !Number.isSafeInteger(r.net)) ? null : add(rows.map(r => r.net)),
      status:missing.length ? '部分项目未纳入' : total > 0 && done === total ? '已完成' : carried ? '上周延续' : '本周纳入'});
  }
  return result;
}

const weeklyFields = ['business', 'staff', 'efficiency', 'delivery', 'notes'];
const weeklyId = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);
const weeklyCount = value => Number.isSafeInteger(value) && value >= 0;
const weeklyText = value => typeof value === 'string' ? value.slice(0, 12000) : '';

// 本周是否有标注/更新/审核动静：已标注变化=有标注，数据总量变化=有更新，已审核/已驳回变化=有审核。
// 没有上周基准（第一次纳入的项目）一律算有变化，避免把新项目误判成什么都没做。
function weeklyActivity(row, baseline) {
  if (!baseline) return true;
  let compared = 0;
  for (const key of ['total', 'done', 'reviewed', 'rejected']) {
    const now = row[key], before = baseline[key];
    if (!weeklyCount(now) || !weeklyCount(before)) continue;
    compared += 1;
    if (now !== before) return true;
  }
  return compared === 0;
}

function weeklyRange(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('周报日期无效');
  const date = new Date(value + 'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('周报日期无效');
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  const start = date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() + 6);
  const end = date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() - 13);
  return {start, end, previous: date.toISOString().slice(0, 10)};
}

function validWeeklyBoards(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(item => {
    try {
      return item?.schema === 1 && typeof item.workspace === 'string' && /^\/workspaces\/[^/]+\/projects\/?$/.test(item.workspace)
        && weeklyRange(item.week).start === item.week && typeof item.collectedAt === 'string' && Number.isFinite(Date.parse(item.collectedAt))
        && (item.groups === undefined || Array.isArray(item.groups) && validWeeklyGroups(item.groups).length === item.groups.length)
        && Array.isArray(item.rows) && item.rows.length > 0 && new Set(item.rows.map(row => row?.id)).size === item.rows.length
        && item.rows.every(row => weeklyId(row?.id) && weeklyCount(row.total) && weeklyCount(row.done) && row.done <= row.total
          && (row.note == null || typeof row.note === 'string')
          && (row.baseline == null || weeklyCount(row.baseline)) && (row.net == null || Number.isSafeInteger(row.net))
          && (row.dormant == null || typeof row.dormant === 'boolean')
          && (row.reviewed == null || (weeklyCount(row.reviewed) && row.reviewed <= row.total))
          && (row.rejected == null || (weeklyCount(row.rejected) && row.rejected <= (weeklyCount(row.reviewed) ? row.reviewed : row.total)))
          && weeklyFields.every(key => row[key] == null || typeof row[key] === 'string'));
    } catch { return false; }
  });
}

function weeklyPrevious({workspace, week, boards = [], snapshots = []}) {
  const previous = weeklyRange(week).previous;
  const saved = validWeeklyBoards(boards).filter(b => b.workspace === workspace && b.week === previous)
    .sort((a, b) => b.collectedAt.localeCompare(a.collectedAt))[0];
  if (saved) return saved.rows;
  // The old snapshot feature grouped entire selections. Recover each project's
  // latest last-week baseline even if this week's selection is different.
  const rows = new Map();
  for (const snapshot of (Array.isArray(snapshots) ? snapshots : []).filter(s => s?.workspace === workspace && s.date >= previous && s.date < week && Array.isArray(s.rows))
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.collectedAt).localeCompare(String(a.collectedAt)))) {
    for (const row of snapshot.rows) if (weeklyId(row?.id) && weeklyCount(row.total) && weeklyCount(row.done) && row.done <= row.total && !rows.has(row.id)) rows.set(row.id, row);
  }
  return [...rows.values()];
}

function weeklyCurrent(boards, workspace, week) {
  return validWeeklyBoards(boards).filter(b => b.workspace === workspace && b.week === week)
    .sort((a, b) => b.collectedAt.localeCompare(a.collectedAt))[0];
}

function weeklyScope({workspace, week, selected = [], excluded = [], boards = [], snapshots = []}) {
  const rows = new Map(), excludedIds = new Set(excluded);
  const current = weeklyCurrent(boards, workspace, week);
  for (const row of [...selected, ...(current?.rows || []), ...weeklyPrevious({workspace, week, boards, snapshots}).filter(r => r.done < r.total)]) {
    if (weeklyId(row?.id) && !excludedIds.has(row.id) && !rows.has(row.id)) rows.set(row.id, {id: row.id, name: weeklyText(row.name)});
  }
  const groups = weeklyGroupsFor(validWeeklyBoards(boards), workspace, week);
  const known = new Map(validWeeklyBoards(boards).filter(b => b.workspace === workspace && b.week <= week).sort((a,b) => a.week.localeCompare(b.week) || a.collectedAt.localeCompare(b.collectedAt)).flatMap(b => b.rows.map(row => [row.id,row])));
  for (const group of groups) if (group.members.some(id => rows.has(id))) {
    for (const id of group.members) if (!rows.has(id) && !excludedIds.has(id)) rows.set(id,{id,name:known.get(id)?.name || `项目 ${id}`});
  }
  return [...rows.values()];
}

function makeWeeklyBoard({workspace, week, projects, rows, boards = [], snapshots = [], collectedAt}) {
  if (!Array.isArray(projects) || !projects.length || !Array.isArray(rows) || rows.length !== projects.length || new Set(projects.map(p => p.id)).size !== projects.length
      || new Set(rows.map(r => r?.id)).size !== rows.length) throw new Error('周报项目读取不完整，未保存');
  const previous = new Map(weeklyPrevious({workspace, week, boards, snapshots}).map(row => [row.id, row]));
  const current = new Map((weeklyCurrent(boards, workspace, week)?.rows || []).map(row => [row.id, row]));
  const values = new Map(rows.map(row => [row.id, row]));
  const result = {schema: 1, workspace, week, collectedAt, groups:weeklyGroupsFor(validWeeklyBoards(boards),workspace,week), rows: projects.map(project => {
    const row = values.get(project.id);
    if (!row || row.error || !weeklyCount(row.total) || !weeklyCount(row.done) || row.done > row.total) throw new Error('项目数量缺失或读取不完整，未保存');
    const prior = previous.get(project.id), existing = current.get(project.id), baseline = prior?.done ?? existing?.baseline ?? null;
    const carry = prior ? prior.done < prior.total : existing?.carried === true;
    return {id: project.id, name: weeklyText(row.name || project.name) || `项目 ${project.id}`, total: row.total, done: row.done,
      note: weeklyText(row.doneNote) || null,
      baseline, net: baseline === null ? null : row.done - baseline, carried: carry,
      dormant: !weeklyActivity(row, prior),
      reviewed: weeklyCount(row.reviewed) ? row.reviewed : null,
      rejected: weeklyCount(row.rejected) ? row.rejected : null,
      status: row.total > 0 && row.done === row.total ? '已完成' : carry ? '上周延续' : '本周纳入',
      ...Object.fromEntries(weeklyFields.map(key => [key, weeklyText(existing?.[key] ?? prior?.[key])]))};
  })};
  if (validWeeklyBoards([result]).length !== 1) throw new Error('周报日期、项目或数量无效，未保存');
  return result;
}

function saveWeeklyBoard(boards, board) {
  if (validWeeklyBoards([board]).length !== 1) throw new Error('周报数据不完整，未保存');
  return [...validWeeklyBoards(boards).filter(b => b.workspace !== board.workspace || b.week !== board.week), board]
    .sort((a, b) => a.week.localeCompare(b.week));
}

function weeklySheet(board) {
  return {name: '周报看板', headers: ['作业项目', '业务方', '标注人力', '数据总量', '已标注数量', '标注进度', '天人效率', '预计交付时间', '备注', '本周新增数量', '状态', '项目ID'], percentColumns: [5],
    rows: weeklyDisplayRows(board).map(row => [row.name, row.business || '', row.staff || '', row.total, row.done, row.total ? row.done / row.total : 0,
      row.efficiency || '', row.delivery || '', row.notes || '', row.net, row.status || '', row.members.join(',')])};
}


const WEEKLY_STATUS_FILTERS = [['all', '全部'], ['active', '进行中'], ['done', '已完成'], ['carried', '上周延续'], ['missing', '部分未纳入']];
const WEEKLY_SORT_KEYS = ['name', 'total', 'done', 'progress', 'net', 'status'];

function weeklyTotals(rows) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  const sum = key => list.reduce((total, row) => total + (Number.isSafeInteger(row[key]) ? row[key] : 0), 0);
  const total = sum('total'), done = sum('done');
  // 只有部分项目有上周基准时，按有基准的部分求和，并回报缺基准的条数（避免整列显示「—」让合计失去意义）。
  const netRows = list.filter(row => Number.isSafeInteger(row.net));
  const net = netRows.length ? netRows.reduce((acc, row) => acc + row.net, 0) : null;
  const netMissing = list.length - netRows.length;
  const finished = list.filter(row => row.status === '已完成').length;
  return {count: list.length, total, done, remain: total - done, net, netMissing, finished, open: list.length - finished,
    progress: total ? done / total * 100 : 0};
}

function weeklyFilterRows(rows, options) {
  const {query = '', status = 'all'} = options || {};
  const keyword = String(query ?? '').trim().toLocaleLowerCase();
  return (Array.isArray(rows) ? rows : []).filter(row => {
    if (status === 'active' && row.status === '已完成') return false;
    if (status === 'done' && row.status !== '已完成') return false;
    if (status === 'carried' && row.status !== '上周延续') return false;
    if (status === 'missing' && row.status !== '部分项目未纳入') return false;
    if (!keyword) return true;
    const members = Array.isArray(row.members) ? row.members.join(' ') : '';
    return `${row.name || ''} ${row.key || row.id || ''} ${members}`.toLocaleLowerCase().includes(keyword);
  });
}

function weeklySortRows(rows, sort) {
  const list = Array.isArray(rows) ? [...rows] : [];
  const key = sort && WEEKLY_SORT_KEYS.includes(sort.key) ? sort.key : '';
  if (!key) return list;
  const direction = sort.dir === 'desc' ? -1 : 1;
  const valueOf = row => key === 'progress' ? (row.total ? row.done / row.total * 100 : 0) : row[key];
  return list.sort((a, b) => {
    const left = valueOf(a), right = valueOf(b);
    if (key === 'name' || key === 'status') return String(left ?? '').localeCompare(String(right ?? ''), 'zh-Hans-CN') * direction;
    if (left == null && right == null) return 0;
    if (left == null) return 1;
    if (right == null) return -1;
    return (left - right) * direction;
  });
}

function weeklyBackup(boards) {
  return {version: 1, exportedAt: new Date().toISOString(), boards: validWeeklyBoards(boards)};
}

function weeklyRestore(input, existing) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch (_) { throw new Error('备份文件不是有效的 JSON'); }
  }
  const source = Array.isArray(data) ? data : data && typeof data === 'object' ? data.boards : null;
  if (!Array.isArray(source)) throw new Error('备份文件缺少周报记录');
  const boards = validWeeklyBoards(source);
  if (!boards.length) throw new Error('备份中没有可恢复的周报记录');
  const key = board => `${board.workspace}|${board.week}`;
  const incoming = new Set(boards.map(key));
  return [...validWeeklyBoards(existing).filter(board => !incoming.has(key(board))), ...boards]
    .sort((a, b) => a.week.localeCompare(b.week));
}

return {WEEKLY_STATUS_FILTERS, WEEKLY_SORT_KEYS, weeklyTotals, weeklyFilterRows, weeklySortRows, weeklyBackup, weeklyRestore, validWeeklyGroups, weeklyGroupsFor, setWeeklyGroup, detachWeeklyMember, removeWeeklyGroup, weeklyDisplayRows, weeklyRange, validWeeklyBoards, weeklyScope, makeWeeklyBoard, saveWeeklyBoard, weeklySheet};
})();
function mountWeeklyBoard(container, callbacks) {
  const STORE = 'insta360-project-weekly-board-v1';
  const localDate = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const currentWeek = () => Weekly.weeklyRange(localDate()).start;
  const STATUS_FILTERS = Weekly.WEEKLY_STATUS_FILTERS;
  const EDIT_FIELDS = {1:'business', 2:'staff', 6:'efficiency', 7:'delivery', 8:'notes'};
  const FIELD_LABELS = {business:'业务方', staff:'标注人力', efficiency:'天人效率', delivery:'预计交付时间', notes:'备注'};
  // [排序键, 表头简称, 完整名称]：简称保证 11 列在 1040px 内不溢出，完整名称进 title/aria-label。
  const COLUMNS = [['name', '项目', '作业项目'], ['', '业务方', '业务方'], ['', '人力', '标注人力'],
    ['total', '总量', '数据总量'], ['done', '已标注', '已标注数量'], ['progress', '进度', '标注进度'],
    ['', '效率', '天人效率'], ['', '交付', '预计交付时间'], ['', '备注', '备注'],
    ['net', '本周新增', '本周新增数量'], ['status', '状态', '状态']];
  const COLUMN_WIDTHS = ['14.5%', '9%', '6%', '7%', '8%', '8%', '7%', '7.5%', '11.5%', '9%', '12.5%'];
  let scope = {workspace:'', selected:[], excluded:[]}, scopeKey = '', scopeWeek = currentWeek(), week = currentWeek(), record = null, controller = null, externalBusy = false, revision = 0, warning = '', editingGroup = '';
  let dataNotice = '', noticeWeek = '';
  let flushFooter = false; // 读取结束后把最终结论同步到面板底部一次，之后的重绘只更新看板内状态行。
  let query = '', statusFilter = 'all', sort = null, saveTimer = 0, includeDormant = false;
  const $ = selector => container.querySelector(selector);

  container.innerHTML = `<div class="week-toolbar">
      <div class="week-toolbar-group"><label class="week-field">周报周次<select data-week-select aria-label="周报周次"></select></label><button type="button" class="week-primary" data-action="weekly-read">读取 / 更新本周</button><button type="button" data-action="weekly-scope" aria-pressed="false" title="收起左侧项目栏，让周报表格占满面板宽度">收起项目栏</button></div>
      <div class="week-toolbar-group"><button type="button" data-action="weekly-copy" disabled>复制表格</button><button type="button" data-action="weekly-export" disabled>导出 Excel</button><span class="week-divider" aria-hidden="true"></span><button type="button" data-action="weekly-delete" disabled>删除本周</button><button type="button" data-action="weekly-backup">备份</button><button type="button" data-action="weekly-restore">恢复</button></div>
    </div>
    <input type="file" data-week-restore accept="application/json,.json" hidden aria-hidden="true" tabindex="-1">
    <div class="week-meta"><p data-week-range class="week-range"></p><div data-week-status class="week-status" role="status" aria-live="polite"></div></div>
    <div data-week-totals class="week-totals"></div>
    <div class="week-filterbar"><input type="search" data-week-search class="week-search" placeholder="搜索项目名称或 ID" aria-label="搜索周报项目" autocomplete="off"><div class="week-chips" role="group" aria-label="按状态筛选">${STATUS_FILTERS.map(([value, label]) => `<button type="button" data-week-filter="${value}" aria-pressed="${value === 'all'}">${label}</button>`).join('')}</div><label class="week-dormant"><input type="checkbox" data-week-dormant> 含本周无变化 <span data-week-dormant-count></span></label><span data-week-count class="week-count"></span></div>
    <details data-week-groups class="week-group-editor" hidden><summary>项目合并 <span data-week-group-count></span></summary>
      <p class="week-help">选择两个以上项目包并命名，其余包继续单独统计。合并项保存后下周继续使用。编辑已有合并项时取消勾选某个成员并保存，就能把ta单独拉出来统计（组里剩不足两个时自动拆开）；勾选已属其他合并项的项目会把它移入当前组。</p>
      <div class="week-group-fields"><label>编辑合并项<select data-week-group-select data-week-group-control aria-label="编辑合并项"></select></label><label>合并名称<input data-week-group-name data-week-group-control maxlength="200" placeholder="例如：城市街拍" aria-label="合并名称"></label></div>
      <div class="week-group-search"><input type="search" data-week-group-search data-week-group-control placeholder="搜索项目名称或 ID" aria-label="搜索合并项目包" autocomplete="off"><button type="button" data-week-group-clear data-week-group-control>清除搜索</button></div>
      <div class="week-group-selection"><span data-week-group-selection role="status" aria-live="polite"></span><div><button type="button" data-week-group-check data-week-group-control>全选当前结果</button><button type="button" data-week-group-uncheck data-week-group-control>取消当前结果</button></div></div>
      <div data-week-group-members class="week-group-members" role="group" aria-label="选择合并的项目包"></div><p data-week-group-no-results class="week-help" hidden>没有匹配的项目包，请更换名称或 ID 搜索。</p>
      <div class="week-group-buttons"><button type="button" data-week-group-save data-week-group-control>保存合并项</button><button type="button" data-week-group-remove data-week-group-control>拆开为单独项目</button></div>
    </details>
    <div class="week-table-wrap"><table class="week-table"><colgroup>${COLUMN_WIDTHS.map(width => `<col style="width:${width}">`).join('')}</colgroup><thead><tr>${COLUMNS.map(([key, short, full]) => key ? `<th scope="col" data-week-sort="${key}" aria-sort="none" title="${full}"><button type="button" data-week-sort="${key}" aria-label="${full}，点击排序">${short}<i aria-hidden="true"></i></button></th>` : `<th scope="col" title="${full}">${short}</th>`).join('')}</tr></thead><tbody data-week-board-body></tbody><tfoot data-week-tfoot></tfoot></table></div>
    <details data-week-skipped class="week-skipped" hidden><summary>本周未纳入 <span data-week-skipped-count></span> · 无标注/更新/审核变化</summary><p data-week-skipped-list class="week-help"></p></details>
    <p data-week-empty class="week-help">勾选项目后点击「读取 / 更新本周」。首次保存建立基准，后续可查看每周进展。</p>
    <details class="week-notes"><summary>口径说明</summary><p>数据总量与已标注数量取平台当前项目汇总，标注进度 = 已标注数量 ÷ 数据总量；本周新增数量 = 当前累计已标注 − 上周累计已标注，无上周基准时显示「—」，回退保留负数。人力等业务列可填写，改后自动保存在本机；历史周只读。</p></details>`;

  function load() { return Weekly.validWeeklyBoards(callbacks.readStorage(STORE, [])); }
  function snapshots() { return callbacks.snapshots?.() || []; }
  function say(message) { $('[data-week-status]').textContent = message; callbacks.onStatus?.(message); }
  // 纯渲染只更新看板内的状态行，不再覆盖面板底部的操作反馈（剔除/删除/累计的提示会被它冲掉）。
  function setStatus(message) { $('[data-week-status]').textContent = message; }
  function write(board) { callbacks.writeStorage(STORE, Weekly.saveWeeklyBoard(load(), board)); }
  function savedForWeek() { return load().filter(b=>b.workspace===scope.workspace && b.week===week).sort((a,b)=>b.collectedAt.localeCompare(a.collectedAt))[0] || null; }
  function projects() { return Weekly.weeklyScope({...scope, week, boards:load(), snapshots:snapshots()}); }

  function actions() {
    const busy = !!controller || externalBusy, isCurrent = week === currentWeek();
    $('[data-action="weekly-read"]').disabled = busy || !isCurrent || !projects().length;
    $('[data-week-select]').disabled = !!controller;
    $('[data-action="weekly-copy"]').disabled = busy || !record;
    $('[data-action="weekly-export"]').disabled = busy || !record;
    $('[data-action="weekly-delete"]').disabled = busy || !record;
    $('[data-action="weekly-backup"]').disabled = !load().length;
    $('[data-action="weekly-restore"]').disabled = busy;
    $('[data-week-search]').disabled = !record;
    $('[data-week-dormant]').disabled = !record;
    for (const chip of container.querySelectorAll('[data-week-filter]')) chip.disabled = !record;
    for (const input of container.querySelectorAll('[data-week-edit]')) input.disabled = busy;
    for (const control of container.querySelectorAll('[data-week-group-control]')) control.disabled = busy || !record || !isCurrent;
    for (const input of container.querySelectorAll('[data-week-group-member]')) input.disabled = busy || !record || !isCurrent;
    $('[data-week-group-remove]').disabled = busy || !record || !isCurrent || !editingGroup;
    for (const button of container.querySelectorAll('[data-week-detach]')) button.disabled = busy || !record || !isCurrent;
    updateSortIndicators();
    updateGroupPicker();
  }

  function updateSortIndicators() {
    for (const th of container.querySelectorAll('th[data-week-sort]')) {
      const active = Boolean(sort) && sort.key === th.dataset.weekSort;
      th.setAttribute('aria-sort', active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none');
      const icon = th.querySelector('i');
      if (icon) icon.textContent = active ? (sort.dir === 'desc' ? '▼' : '▲') : '⇅';
    }
  }

  function updateGroupPicker() {
    const query=$('[data-week-group-search]').value.trim().toLocaleLowerCase();
    const inputs=[...container.querySelectorAll('[data-week-group-member]')];
    for(const input of inputs)input.parentElement.hidden=!input.parentElement.dataset.search.includes(query);
    const visible=inputs.filter(input=>!input.parentElement.hidden), available=visible.filter(input=>!input.disabled);
    $('[data-week-group-selection]').textContent=`已选 ${inputs.filter(input=>input.checked).length} 个 · 显示 ${visible.length} / ${inputs.length} 个`;
    $('[data-week-group-no-results]').hidden=visible.length>0 || !record;
    $('[data-week-group-check]').disabled=!available.some(input=>!input.checked);
    $('[data-week-group-uncheck]').disabled=!available.some(input=>input.checked);
    $('[data-week-group-clear]').disabled=$('[data-week-group-search]').disabled || !$('[data-week-group-search]').value;
  }

  function selectGroupResults(checked) {
    if(!record||controller||externalBusy||week!==currentWeek())return;
    for(const input of container.querySelectorAll('[data-week-group-member]'))if(!input.disabled&&!input.parentElement.hidden)input.checked=checked;
    updateGroupPicker();
  }

  function renderGroups() {
    const groups=record?.groups || [], select=$('[data-week-group-select]');
    $('[data-week-groups]').hidden=!record || week!==currentWeek();
    $('[data-week-group-count]').textContent=groups.length?`（${groups.length} 个合并项）`:'（可选）';
    if(!groups.some(group=>group.id===editingGroup))editingGroup='';
    select.replaceChildren();
    const fresh=document.createElement('option');fresh.value='';fresh.textContent='新建合并项';select.append(fresh);
    for(const group of groups){const option=document.createElement('option');option.value=group.id;option.textContent=group.name;select.append(option);}
    select.value=editingGroup;
    const current=groups.find(group=>group.id===editingGroup);
    $('[data-week-group-name]').value=current?.name || '';
    $('[data-week-group-save]').textContent=current?'保存修改':'保存合并项';
    const members=$('[data-week-group-members]');members.replaceChildren();
    const available=new Map((record?.rows||[]).map(row=>[row.id,row]));
    for(const id of current?.members || [])if(!available.has(id))available.set(id,{id,name:`项目 ${id}（本周未纳入）`});
    for(const row of available.values()){
      const other=groups.find(group=>group.id!==editingGroup && group.members.includes(row.id));
      const label=document.createElement('label'),checkbox=document.createElement('input'),text=document.createElement('span');
      checkbox.type='checkbox';checkbox.dataset.weekGroupMember=row.id;checkbox.dataset.occupied=String(!!other);checkbox.checked=!!current?.members.includes(row.id);
      label.dataset.search=`${row.name} ${row.id}`.toLocaleLowerCase();label.dataset.occupied=String(!!other);label.classList.toggle('is-occupied',!!other);
      text.textContent=`${row.name} · ID ${row.id}${other?` · 已归入「${other.name}」，勾选将移入本组`:''}`;label.title=text.textContent;label.append(checkbox,text);members.append(label);
    }
    actions();
  }

  function saveGroup() {
    if(!record||controller||externalBusy||week!==currentWeek())return;
    try{
      const id=editingGroup || `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
      const members=[...container.querySelectorAll('[data-week-group-member]:checked')].map(input=>input.dataset.weekGroupMember);
      const before=record;
      const updated=Weekly.setWeeklyGroup(record,{id,name:$('[data-week-group-name]').value,members});
      const kept=updated.groups.some(group=>group.id===id);
      const wasExisting=before.groups.some(group=>group.id===id);
      const dropped=before.groups.filter(group=>group.id!==id && !updated.groups.some(next=>next.id===group.id));
      write(updated);record=updated;editingGroup=kept?id:'';render();
      if(!kept)say(`已保存：合并项「${before.groups.find(group=>group.id===id)?.name || '合并项'}」剩不足两个成员，已自动拆开，各项目恢复单独统计。`);
      else if(dropped.length)say(`合并项已保存；原合并项「${dropped.map(group=>group.name).join('」「')}」剩不足两个成员，已自动拆开。`);
      else if(wasExisting)say('合并项修改已保存，未合并的项目仍单独统计。');
      else say('合并项已保存，未合并的项目仍单独统计。');
    }catch(error){say(`合并设置未保存：${error.message}`);}
  }

  function detachMember(groupId, memberId) {
    if(!record||controller||externalBusy||week!==currentWeek())return;
    try{
      const name=record.rows.find(row=>row.id===memberId)?.name || `项目 ${memberId}`;
      const updated=Weekly.detachWeeklyMember(record,groupId,memberId);
      const dissolved=!updated.groups.some(group=>group.id===groupId);
      write(updated);record=updated;
      if(dissolved && editingGroup===groupId)editingGroup='';
      render();
      say(dissolved?`已把「${name}」单独拉出来统计；原合并项不足两个成员，已自动拆开。`:`已把「${name}」单独拉出来统计，其余成员继续合并统计。`);
    }catch(error){say(`未能单独统计：${error.message}`);}
  }

  function removeGroup() {
    if(!record||!editingGroup||controller||externalBusy||week!==currentWeek())return;
    try{const updated=Weekly.removeWeeklyGroup(record,editingGroup);write(updated);record=updated;editingGroup='';render();say('已拆开，各项目恢复单独统计，原始数量和信息已保留。');}
    catch(error){say(`拆开未保存：${error.message}`);}
  }

  function renderRow(row) {
    const tr = document.createElement('tr');
    tr.dataset.weekProject = row.id;
    if (row.status === '已完成') tr.classList.add('week-complete');
    if (row.carried) tr.classList.add('week-carried');
    for (let index = 0; index < COLUMNS.length; index++) {
      const td = document.createElement('td');
      if (EDIT_FIELDS[index]) {
        const field = EDIT_FIELDS[index];
        if (week !== currentWeek()) td.textContent = row[field] || '—';
        else {
          const input = document.createElement(field === 'notes' ? 'textarea' : 'input');
          input.dataset.weekEdit = field; input.dataset.id = row.id; input.value = row[field] || '';
          input.maxLength = 12000; input.placeholder = '填写';
          input.setAttribute('aria-label', `${FIELD_LABELS[field]} · ${row.name}（ID ${row.members.join(', ')}）`);
          td.append(input);
        }
      } else if (index === 0) {
        const title = document.createElement('strong');
        title.className = 'week-name'; title.textContent = row.name; title.title = `项目ID ${row.members.join(', ')}`;
        td.append(title);
        if (row.dormant) {
          const mark = document.createElement('span');
          mark.className = 'week-dormant-mark'; mark.textContent = '无变化';
          mark.title = '本周没有标注、更新或审核变化';
          td.append(mark);
        }
        if (row.grouped) {
          const details = document.createElement('details'); details.dataset.weekGroupDetail = row.id;
          const summary = document.createElement('summary');
          summary.textContent = `${row.members.length - row.missing.length}/${row.members.length} 个包 · 查看明细`;
          details.append(summary);
          for (const id of row.members) {
            const item = record.rows.find(r => r.id === id), line = document.createElement('p');
            line.textContent = item ? `${item.name}（ID ${id}）：${item.done} / ${item.total}，${item.total ? (item.done / item.total * 100).toFixed(2) : '0.00'}%` : `ID ${id}：本周未纳入`;
            if (week === currentWeek() && record.groups.some(group => group.id === row.id && group.members.includes(id))) {
              const button = document.createElement('button');
              button.type = 'button'; button.className = 'week-detach'; button.textContent = '单独统计';
              button.dataset.weekDetach = row.id; button.dataset.weekMember = id;
              button.title = '把这个项目从合并项里拉出来单独统计；组里剩不足两个时整组自动拆开';
              button.setAttribute('aria-label', `把${item?.name || `项目 ${id}`}单独拉出来统计`);
              line.append(' ', button);
            }
            details.append(line);
          }
          td.append(details);
        }
      } else if (index === 3) td.textContent = row.total.toLocaleString('en-US');
      else if (index === 4) {
        td.textContent = row.done.toLocaleString('en-US');
        if (row.note) {
          const mark = document.createElement('span');
          mark.className = 'week-note-mark'; mark.textContent = '*'; mark.title = row.note;
          td.append(mark); td.title = row.note;
        }
      }
      else if (index === 5) {
        const percent = row.total ? row.done / row.total * 100 : 0;
        const text = document.createElement('span'); text.className = 'week-percent'; text.textContent = `${percent.toFixed(2)}%`;
        const bar = document.createElement('span'); bar.className = 'week-bar'; bar.setAttribute('aria-hidden', 'true');
        const fill = document.createElement('i'); fill.style.width = `${Math.max(0, Math.min(100, percent))}%`; bar.append(fill);
        td.append(text, bar);
      } else if (index === 9) {
        td.className = 'week-net';
        td.textContent = row.net == null ? '—' : (row.net > 0 ? '+' : '') + row.net;
        if (row.net > 0) td.classList.add('is-up'); else if (row.net < 0) td.classList.add('is-down');
        td.title = row.net == null ? '无上周基准，无法计算新增' : '当前累计已标注 − 上周累计已标注';
      } else {
        const badge = document.createElement('span'); badge.className = 'week-badge'; badge.dataset.weekBadge = row.status || '';
        badge.textContent = row.status || '—'; td.append(badge);
      }
      tr.append(td);
    }
    return tr;
  }

  function renderTotals(display, rows) {
    const foot = $('[data-week-tfoot]'); foot.replaceChildren();
    const summary = $('[data-week-totals]'); summary.replaceChildren();
    if (!record) { $('[data-week-count]').textContent = ''; return; }
    const totals = Weekly.weeklyTotals(rows);
    const tr = document.createElement('tr');
    const cells = [`合计 · ${rows.length} 项`, '', '', totals.total.toLocaleString('en-US'), totals.done.toLocaleString('en-US'), null, '', '', '', totals.net == null ? '—' : (totals.net > 0 ? '+' : '') + totals.net.toLocaleString('en-US'), `完成 ${totals.finished} / 未完成 ${totals.open}`];
    cells.forEach((value, index) => {
      const cell = document.createElement(index === 0 ? 'th' : 'td');
      if (index === 0) cell.scope = 'row';
      if (value === null) {
        const percent = document.createElement('span'); percent.className = 'week-percent'; percent.textContent = `${totals.progress.toFixed(2)}%`;
        const bar = document.createElement('span'); bar.className = 'week-bar'; bar.setAttribute('aria-hidden', 'true');
        const fill = document.createElement('i'); fill.style.width = `${Math.max(0, Math.min(100, totals.progress))}%`; bar.append(fill);
        cell.append(percent, bar);
      } else cell.textContent = value;
      tr.append(cell);
    });
    if (totals.netMissing) tr.children[9].title = `${totals.netMissing} 项无上周基准，未计入新增合计`;
    foot.append(tr);
    const overall = Weekly.weeklyTotals(display);
    const netText = overall.net == null ? '—' : `${overall.net > 0 ? '+' : ''}${overall.net.toLocaleString('en-US')}`;
    const netHint = overall.netMissing ? `${overall.netMissing} 项本周新纳入或缺上周基准，未计入新增合计` : '';
    const chunks = [[`${display.length} 项 / ${record.rows.length} 个包`, ''], ['数据总量', overall.total.toLocaleString('en-US')],
      ['已标注', overall.done.toLocaleString('en-US')], ['标注进度', `${overall.progress.toFixed(2)}%`],
      ['本周新增', netText, netHint], ['完成', `${overall.finished} / 未完成 ${overall.open}`]];
    if (rows.length !== display.length) chunks.push([`当前筛选 ${rows.length} 项`, '']);
    for (const [label, value, hint] of chunks) {
      const span = document.createElement('span'); span.className = 'week-total';
      const name = document.createElement('span'); name.className = 'week-total-label'; name.textContent = label; span.append(name);
      if (value) { const strong = document.createElement('b'); strong.textContent = value; span.append(strong); }
      if (hint) { span.title = hint; const dot = document.createElement('span'); dot.className = 'week-total-hint'; dot.textContent = '*'; span.append(dot); }
      summary.append(span);
    }
    $('[data-week-count]').textContent = `显示 ${rows.length} / ${display.length}`;
  }

  function render() {
    const select = $('[data-week-select]'), weeks = [...new Set([currentWeek(), ...load().filter(b=>b.workspace===scope.workspace).map(b=>b.week)])].sort().reverse();
    if (!weeks.includes(week)) week = currentWeek();
    select.replaceChildren(...weeks.map(value=>{const option=document.createElement('option');option.value=value;const range=Weekly.weeklyRange(value);option.textContent=`${range.start} 至 ${range.end}${value===currentWeek()?' · 本周':''}`;return option;}));
    select.value=week;
    const range=Weekly.weeklyRange(week);
    $('[data-week-range]').textContent=`${range.start} 至 ${range.end}${record ? ` · 采集于 ${new Date(record.collectedAt).toLocaleString('zh-CN',{hour12:false})}` : ' · 尚未读取'}`;
    const display = record ? Weekly.weeklyDisplayRows(record, {includeDormant}) : [];
    const dormant = record ? record.rows.filter(row => row.dormant) : [];
    const rows = Weekly.weeklySortRows(Weekly.weeklyFilterRows(display, {query, status:statusFilter}), sort);
    const body = $('[data-week-board-body]'); body.replaceChildren();
    $('[data-week-empty]').hidden = !!record;
    for (const row of rows) body.append(renderRow(row));
    if (record && !rows.length) {
      const empty = document.createElement('tr'), cell = document.createElement('td');
      cell.colSpan = COLUMNS.length; cell.className = 'week-no-match';
      cell.textContent = display.length ? '没有符合当前筛选的项目，调整搜索词或状态筛选后再试。'
        : dormant.length ? '本周读取的项目都没有标注、更新、审核变化，按规则未纳入周报；勾选「含本周无变化」可查看。'
        : '本周还没有项目，先勾选项目并读取。';
      empty.append(cell); body.append(empty);
    }
    renderTotals(display, rows);
    const skipped = $('[data-week-skipped]');
    skipped.hidden = !dormant.length;
    if (dormant.length) {
      $('[data-week-skipped-count]').textContent = `${dormant.length} 项`;
      $('[data-week-skipped-list]').textContent = dormant.map(row => `${row.name}（ID ${row.id}）`).join('、');
    }
    const toggle = $('[data-week-dormant]');
    toggle.checked = includeDormant;
    $('[data-week-dormant-count]').textContent = dormant.length ? `（${dormant.length}）` : '';
    const carried = record ? record.rows.filter(r => r.carried).length : 0;
    const dormantText = dormant.length ? ` · ${dormant.length} 项本周无变化，未纳入` : '';
    const notice = dataNotice && noticeWeek === week ? ` · ${dataNotice}` : '';
    const savedText = record
      ? (week === currentWeek()
        ? `本周周报已保存 · ${carried} 个上周延续项目 · 业务列可直接修改，改后自动保存${notice}${dormantText}`
        : `历史周 ${record.week} · 只读${carried ? ` · ${carried} 个上周延续项目` : ''}${notice}${dormantText}`)
      : '尚无本周记录。点「读取 / 更新本周」按平台最新数据生成；不会把未读取数量当成 0。';
    if (!controller) { if (warning || flushFooter) { say(warning || savedText); flushFooter = false; } else setStatus(savedText); }
    renderGroups(); actions(); callbacks.onChange?.();
  }

  async function read() {
    if(controller||externalBusy||week!==currentWeek())return;
    const selected=projects();if(!selected.length)return;
    const run=++revision, context={...scope}, selectedWeek=week;
    controller=new AbortController();const signal=controller.signal;
    warning='';actions();callbacks.onBusy?.(true);say(`正在读取本周 ${selected.length} 个项目…`);
    const values=[],failures=[];let next=0;
    async function worker(){
      while(!signal.aborted && next<selected.length){
        const project=selected[next++];
        try{const row=await callbacks.readProject(project.id,signal);if(signal.aborted)return;values.push({...row,id:project.id,name:row.name||project.name});}
        catch(error){if(signal.aborted)return;failures.push(`${project.name||project.id}：${error.message}`);if(error.auth){failures.push('登录状态失效');controller?.abort();}}
        if(run===revision && !signal.aborted)say(`正在读取本周项目：${values.length+failures.length}/${selected.length}…`);
      }
    }
    try {
      await Promise.all([worker(),worker()]);
      if(signal.aborted)throw new Error('已停止读取');
      if(run!==revision||selectedWeek!==currentWeek())throw new Error('项目范围或周次已改变');
      if(failures.length)throw new Error(failures.join('；'));
      const updated=Weekly.makeWeeklyBoard({workspace:context.workspace,week:selectedWeek,projects:selected,rows:values,boards:load(),snapshots:snapshots(),collectedAt:new Date().toISOString()});
      write(updated);record=updated;
      const notes=values.filter(row=>row.doneNote);
      dataNotice=notes.length?`${notes.length} 项已标注数大于总任务数，已按总任务数计入（${notes.slice(0,2).map(row=>row.name||row.id).join('、')}${notes.length>2?' 等':''}）`:'';
      noticeWeek=selectedWeek;
      flushFooter=true;
    } catch(error) { if(run===revision)warning=`本次未保存：${error.message}。已保存的周报保持不变。`; }
    finally {if(run===revision){controller=null;render();callbacks.onBusy?.(false);}}
  }

  function sheets() {
    if(!record)return [];
    const result=[Weekly.weeklySheet(record)];
    if(record.groups?.length){
      result.push({...Weekly.weeklySheet({...record,groups:[]}),name:'周报项目明细'});
      result.push({name:'周报合并设置',headers:['合并名称','成员项目ID','本周纳入ID','未纳入ID','业务方','标注人力','天人效率','预计交付时间','备注'],rows:record.groups.map(group=>[group.name,group.members.join(','),group.members.filter(id=>record.rows.some(r=>r.id===id)).join(','),group.members.filter(id=>!record.rows.some(r=>r.id===id)).join(','),...['business','staff','efficiency','delivery','notes'].map(key=>group[key]||'')])});
    }
    result.push({name:'周报范围与口径',headers:['项目','说明'],rows:[['周报周期',`${record.week} 至 ${Weekly.weeklyRange(record.week).end}`],['工作区',record.workspace],['采集时间',record.collectedAt],['累计方式','当前平台累计已标注；上周累计 + 本周新增数量 = 当前累计，同周刷新覆盖记录，不重复累加。'],['本周新增数量','与上周相同项目ID的已标注累计数之差；无基准留空，回退保留负数。'],['项目合并','同一工作区内手工分组；总量和已标注相加，进度按合计数量计算。人力、效率手工填写。组内成员均有基准时合计新增；部分成员未纳入时明确提示，新增留空。'],['数据总量与进度','平台当前项目总任务数和已标注任务数；不是本周新增数据量。'],['范围','本周所选项目、本周已保存项目、上周未完成项目及其合并组成员的并集，排除已剔除项目。'],
       ['纳入条件','本周有标注（已标注数量变化）、更新（数据总量变化）或审核（已审核/已驳回变化）的项目才纳入；无变化的项目不占周报行，列在「本周未纳入」，勾选「含本周无变化」可一并查看。'],['保存位置','此浏览器油猴存储；更换浏览器不会自动同步。']]});
    if (record.rows.some(row => row.note)) result.at(-1).rows.push(['已标注数大于总任务数', '已按总任务数计入，原始数值以平台为准；受影响的项目在已标注列带 * 标记，悬停可看说明。']);
    const dormantRows = record.rows.filter(row => row.dormant);
    if (dormantRows.length) result.at(-1).rows.push(['本周未纳入', `${dormantRows.length} 项本周无标注、更新或审核变化：${dormantRows.slice(0, 12).map(row => `${row.name}（ID ${row.id}）`).join('、')}${dormantRows.length > 12 ? ' 等' : ''}`]);
    return result;
  }

  async function copy(){
    if(!record||controller)return;
    const sheet=Weekly.weeklySheet(record);
    const rows=sheet.rows.map(row=>row.map((v,i)=>i===5?`${(v*100).toFixed(2)}%`:v));
    const text=[sheet.headers,...rows].map(row=>row.map(v=>String(v??'').replace(/[\t\r\n]/g,' ')).join('\t')).join('\n');
    try{if(typeof GM_setClipboard==='function')GM_setClipboard(text,'text');else await navigator.clipboard.writeText(text);say('已复制周报表，可直接粘贴到表格。');}catch{say('复制失败，请导出周报 Excel。');}
  }

  function exportFile(){
    if(!record||controller)return;
    try{const url=URL.createObjectURL(new Blob([Core.workbookBytes(sheets())],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const a=document.createElement('a');a.href=url;a.download=`项目周报_${record.week}.xlsx`;container.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);say('已导出周报 Excel。');}catch(error){say(`导出失败：${error.message}`);}
  }

  function deleteWeek() {
    if (!record || controller || externalBusy) return;
    const range = Weekly.weeklyRange(record.week);
    if (!window.confirm(`确定删除 ${range.start} 至 ${range.end} 已保存的周报记录？删除后需要重新读取，建议先点「备份」导出 JSON。`)) return;
    try {
      callbacks.writeStorage(STORE, load().filter(board => board.workspace !== record.workspace || board.week !== record.week));
      record = null; warning = ''; editingGroup = ''; query = ''; statusFilter = 'all'; sort = null; dataNotice = ''; noticeWeek = '';
      $('[data-week-search]').value = '';
      render(); say('已删除本周记录，可以重新读取。');
    } catch (error) { say(`删除失败：${error.message}`); }
  }

  function backup() {
    try {
      const boards = load();
      if (!boards.length) { say('还没有可备份的周报记录。'); return; }
      const payload = Weekly.weeklyBackup(boards);
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], {type:'application/json'}));
      const a = document.createElement('a'); a.href = url; a.download = `周报备份_${localDate()}.json`;
      container.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
      say(`已导出 ${payload.boards.length} 条周报记录，换浏览器时可用「恢复」导回。`);
    } catch (error) { say(`备份失败：${error.message}`); }
  }

  async function restore(file) {
    if (!file || controller) return;
    try {
      const text = await file.text();
      const incoming = Weekly.weeklyRestore(text, []);
      if (!window.confirm(`将恢复 ${incoming.length} 条周报记录；同工作区同周次的现有记录会被覆盖，其余保留。是否继续？`)) return;
      callbacks.writeStorage(STORE, Weekly.weeklyRestore(text, load()));
      record = savedForWeek(); warning = ''; editingGroup = ''; render();
      say(`已恢复 ${incoming.length} 条周报记录。`);
    } catch (error) { say(`恢复失败：${error.message}`); }
  }

  function flushEdit() {
    clearTimeout(saveTimer); saveTimer = 0;
    if (!record) return;
    try { write(record); say('业务信息已保存到本周周报。'); }
    catch (error) { say(`保存失败：${error.message}`); }
  }

  $('[data-week-select]').addEventListener('change',event=>{week=event.target.value;warning='';editingGroup='';record=savedForWeek();render();});
  $('[data-week-search]').addEventListener('input',event=>{query=event.target.value;render();});
  $('[data-week-dormant]').addEventListener('change',event=>{includeDormant=event.target.checked;render();});
  $('[data-week-restore]').addEventListener('change',event=>{const file=event.target.files?.[0];event.target.value='';restore(file);});
  container.addEventListener('click',event=>{
    const detachEvent = event.target.closest('[data-week-detach]');
    if (detachEvent) { detachMember(detachEvent.dataset.weekDetach, detachEvent.dataset.weekMember); return; }
    const chipEvent = event.target.closest('[data-week-filter]');
    if (chipEvent) { statusFilter = chipEvent.dataset.weekFilter; render(); return; }
    const sortEvent = event.target.closest('button[data-week-sort]');
    if (sortEvent) {
      const key = sortEvent.dataset.weekSort;
      sort = !sort || sort.key !== key ? {key, dir:'asc'} : sort.dir === 'asc' ? {key, dir:'desc'} : null;
      render(); return;
    }
  });
  container.addEventListener('input',event=>{
    const field=event.target.dataset?.weekEdit,id=event.target.dataset?.id;
    if(!field||!record||week!==currentWeek())return;
    const row=record.rows.find(r=>r.id===id);if(!row)return;
    row[field]=event.target.value;
    clearTimeout(saveTimer);
    saveTimer=setTimeout(()=>{saveTimer=0;try{write(record);const cell=event.target.closest('td');if(cell){cell.classList.add('is-saved');setTimeout(()=>cell.classList.remove('is-saved'),900);}}catch(error){say(`保存失败：${error.message}`);}},400);
  });
  container.addEventListener('change',event=>{
    if(!event.target.dataset?.weekEdit)return;
    const field=event.target.dataset.weekEdit,id=event.target.dataset.id;
    const row=record?.rows.find(r=>r.id===id);if(!row)return;
    row[field]=event.target.value;
    flushEdit();
  });
  $('[data-week-group-select]').addEventListener('change',event=>{editingGroup=event.target.value;renderGroups();});
  $('[data-week-group-search]').addEventListener('input',()=>{updateGroupPicker();$('[data-week-group-members]').scrollTop=0;});
  $('[data-week-group-clear]').addEventListener('click',()=>{$('[data-week-group-search]').value='';updateGroupPicker();$('[data-week-group-members]').scrollTop=0;$('[data-week-group-search]').focus();});
  $('[data-week-group-members]').addEventListener('change',updateGroupPicker);
  $('[data-week-group-check]').addEventListener('click',()=>selectGroupResults(true));
  $('[data-week-group-uncheck]').addEventListener('click',()=>selectGroupResults(false));
  $('[data-week-group-save]').addEventListener('click',saveGroup);
  $('[data-week-group-remove]').addEventListener('click',removeGroup);

  return {
    setScope(value){
      const key=JSON.stringify(value),now=currentWeek();
      if(key===scopeKey && now===scopeWeek)return;
      if(now!==scopeWeek)week=now;
      scopeWeek=now;scopeKey=key;revision++;controller?.abort();controller=null;scope=value;warning='';
      if(week!==now&&!load().some(b=>b.workspace===scope.workspace&&b.week===week))week=now;
      record=savedForWeek();render();callbacks.onBusy?.(false);
    },
    setExternalBusy(value){externalBusy=value;actions();},
    read,copy,export:exportFile,sheets,deleteWeek,backup,restore,
    isBusy(){return !!controller;},hasData(){return !!record;},needsReview(){return !!warning;},
    cancel(){controller?.abort();},dispose(){revision++;clearTimeout(saveTimer);controller?.abort();controller=null;container.replaceChildren();},
  };
}
(function () {
  'use strict';
  const PANEL_ID = 'insta360-id-copy-panel';
  const LAUNCHER_ID = 'insta360-project-stats-launcher';
  const STORE_KEY = 'insta360-collected-projects-v2';
  const LEGACY_KEY = 'insta360-collected-project-ids-v1';
  const SNAPSHOT_KEY = 'insta360-project-weekly-snapshots-v1';
  const CARD_SELECTOR = '.ls-project-card, article[class*="project-card"], [data-project-id]';
  let pageProjects = [];
  let previousScope = '';
  let refreshTimer;
  let panel;
  let launcher;
  let panelOpen = false;
  const UI_KEY = 'insta360-project-stats-ui-v1';
  const uiPrefs = (() => { try { const saved = readStorage(UI_KEY, null); return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}; } catch (_) { return {}; } })();
  const savedSize = uiPrefs.panelSize;
  let panelSize = savedSize && Number.isFinite(savedSize.width) && Number.isFinite(savedSize.height)
    ? {width: savedSize.width, height: savedSize.height, left: Number.isFinite(savedSize.left) ? savedSize.left : undefined} : null;
  let scopeCollapsed = uiPrefs.scopeCollapsed === true;
  let panelMaximized = false;
  function saveUiPrefs() {
    const value = {panelSize: panelSize ? {width: panelSize.width, height: panelSize.height, left: panelSize.left} : null, scopeCollapsed};
    try { if (typeof GM_setValue === 'function') GM_setValue(UI_KEY, value); else sessionStorage.setItem(UI_KEY, JSON.stringify(value)); } catch (_) { /* 偏好保存失败不影响使用。 */ }
  }
  let panelDrag = null;
  let view = 'page';
  let listSignature = '';
  let statistics = null;
  let statisticsKey = '';
  let weeklyDate = dateKey(new Date());
  let historySignature = '';
  let reviewTools = null;
  let weeklyBoard = null;
  let toolView = 'overview';
  let projectSearch = '';

  function workspacePath() { return location.pathname.match(/\/workspaces\/[^/]+\/projects/)?.[0] || location.pathname; }
  function matchesSearch(project) { return `${project.name} ${project.id}`.toLocaleLowerCase().includes(projectSearch.trim().toLocaleLowerCase()); }
  function parseInput(text) {
    let value = String(text).trim();
    const array = /^(?:idlist\s*=\s*)?\[([\s\S]*)\]$/i.exec(value);
    if (array) value = array[1];
    if (!value.trim()) throw apiError('请输入项目 ID 或项目链接。');
    const ids = value.split(/[\s,，]+/).filter(Boolean).map(token => {
      if (/^[1-9]\d*$/.test(token)) return token;
      let url;
      try { url = new URL(token, location.origin); } catch (_) { /* 下方统一提示。 */ }
      const id = url?.origin === location.origin && url.pathname.match(/\/projects\/([1-9]\d*)(?:\/|$)/)?.[1];
      if (!id) throw apiError('请只粘贴正整数项目 ID、项目链接或 idlist 列表。');
      return id;
    });
    return validIds(ids);
  }

  function setToolView(mode) {
    toolView = ['overview', 'history', 'comments', 'weekly'].includes(mode) ? mode : 'overview';
    for (const viewName of ['overview', 'history', 'comments', 'weekly']) {
      const tab = panel.querySelector(`[data-action="view-${viewName}"]`);
      tab.setAttribute('aria-selected', String(toolView === viewName));
      tab.tabIndex = toolView === viewName ? 0 : -1;
    }
    panel.querySelector('[data-overview]').hidden = toolView !== 'overview';
    panel.querySelector('[data-review-tools]').hidden = !['history','comments'].includes(toolView);
    panel.querySelector('[data-week-board]').hidden = toolView !== 'weekly';
    panel.classList.toggle('is-weekly', toolView === 'weekly');
    reviewTools?.setView(toolView);
  }

  function updateDashboardActions() {
    if (!panel) return;
    const overviewBusy = !!statistics?.running, reviewBusy = !!reviewTools?.isBusy(), weeklyBusy = !!weeklyBoard?.isBusy();
    const busy = overviewBusy || reviewBusy || weeklyBusy;
    const start = panel.querySelector('[data-action="stats"]');
    if (start) start.disabled = busy || !selected(activeProjects()).length;
    const stop = panel.querySelector('[data-action="stop-all"]');
    if (stop) stop.hidden = !busy;
    const exportButton = panel.querySelector('[data-action="export-all"]');
    if (exportButton) exportButton.disabled = busy || !(statistics && !statistics.running || reviewTools?.hasData() || weeklyBoard?.hasData());
    reviewTools?.setExternalBusy(overviewBusy || weeklyBusy);
    weeklyBoard?.setExternalBusy(overviewBusy || reviewBusy);
  }

  function overviewSheets() {
    if (!statistics || statistics.running) return [];
    return [{ name: '项目进度', headers: ['项目ID', '项目名称', '总任务数', '已标注', '已审核（含驳回）', '审核通过', '审核驳回', '标注进度', '审核进度', '采集时间', '读取状态'], percentColumns: [7, 8],
      rows: statistics.projects.map(project => {
        const row = statistics.rows.get(project.id);
        return [project.id, row?.name || displayName(project), row?.total ?? null, row?.done ?? null, row?.reviewed ?? null, row?.accepted ?? null, row?.rejected ?? null,
          row && !row.error ? (row.total ? row.done / row.total : 0) : null,
          row && !row.error && row.reviewed !== null ? (row.total ? row.reviewed / row.total : 0) : null,
          statistics.collectedAt, !row ? '未查询' : row.error || row.reviewError || '成功'];
      }) }];
  }

  function exportAll() {
    if (statistics?.running || reviewTools?.isBusy() || weeklyBoard?.isBusy()) return;
    const sheets = [...overviewSheets(), ...(reviewTools?.sheets() || []), ...(weeklyBoard?.sheets() || [])];
    if (!sheets.length) { notify('请先读取项目进度、历史通过率或评论。'); return; }
    const readState = reviewTools?.readState() || {};
    sheets.push({ name: '本次导出范围', headers: ['功能', '读取状态', '说明'], rows: [
      ['项目进度', statistics ? reportHeading(statistics, reportTotals(statistics)) : '未读取', '平台当前任务数量与进度；不是历史通过率。'],
      ['历史通过率', readState.history ? '已读取' : '未读取', `${readState.start || '不限'} 至 ${readState.end || '不限'}；数据统计/标注信息，通过÷（通过+驳回），不计申诉通过。`],
      ['全部评论', readState.comments ? '已读取' : '未读取', '全部时间；不同项目分别建表，同项目按标注员合并。'],
      ['周报看板', weeklyBoard?.hasData() ? '已保存' : '未读取', '周次、工作区与采集时间见周报范围与口径；含上周未完成延续项目，可能超出左侧当前所选范围。'],
      ['所选项目', String(selected(activeProjects()).length), selected(activeProjects()).map(project => project.id).join(', ')],
    ] });
    const needsReview = weeklyBoard?.needsReview() || reviewTools?.needsReview() || statistics && (() => { const totals = reportTotals(statistics); return statistics.reason || totals.failed || totals.pending || totals.reviewMissing; })();
    try {
      const bytes = Core.workbookBytes(sheets), url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = `项目统计_${needsReview ? '待核对_' : ''}${dateKey(new Date())}.xlsx`;
      panel.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
      notify('已导出当前所选项目的已读数据，未读取的功能在导出范围表中说明。');
    } catch (error) { notify('导出失败：' + error.message); }
  }

  function validIds(values) {
    return [...new Set((Array.isArray(values) ? values : [])
      .map(String).filter(id => /^[1-9]\d*$/.test(id)))];
  }

  function projectsOf(values) {
    const unique = new Map();
    for (const value of Array.isArray(values) ? values : []) {
      const id = String(value && typeof value === 'object' ? value.id : value);
      if (!/^[1-9]\d*$/.test(id)) continue;
      const name = value && typeof value.name === 'string'
        ? value.name.replace(/\s+/g, ' ').trim() : '';
      if (!unique.has(id)) unique.set(id, {id, name});
      else if (!unique.get(id).name && name) unique.get(id).name = name;
    }
    return [...unique.values()];
  }

  function readStorage(key, fallback) {
    return typeof GM_getValue === 'function' ? GM_getValue(key, fallback)
      : JSON.parse(sessionStorage.getItem(key) || JSON.stringify(fallback));
  }

  function loadState() {
    try {
      const saved = readStorage(STORE_KEY, null);
      if (saved && typeof saved === 'object') {
        return {projects: projectsOf(saved.projects), excluded: validIds(saved.excluded)};
      }
      return {projects: projectsOf(readStorage(LEGACY_KEY, [])), excluded: []};
    } catch (_) { return {projects: [], excluded: []}; }
  }

  const state = loadState();

  function saveState() {
    if (typeof GM_setValue === 'function') GM_setValue(STORE_KEY, state);
    else sessionStorage.setItem(STORE_KEY, JSON.stringify(state));
  }

  function isVisible(element) {
    if (!element.getClientRects().length) return false;
    for (let node = element; node instanceof Element; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node.hidden || style.display === 'none' || style.visibility === 'hidden'
          || style.visibility === 'collapse' || style.opacity === '0') return false;
    }
    return true;
  }

  function idOf(element) {
    const ownId = element.getAttribute('data-project-id');
    if (/^[1-9]\d*$/.test(ownId || '')) return ownId;
    const links = [];
    const parent = element.closest('a[href]');
    if (parent) links.push(parent);
    links.push(...element.querySelectorAll('a[href]'));
    for (const link of links) {
      let url;
      try { url = new URL(link.getAttribute('href'), location.href); } catch (_) { continue; }
      if (url.origin !== location.origin) continue;
      const match = url.pathname.match(/\/projects\/([1-9]\d*)(?:\/|$)/);
      if (match) return match[1];
    }
    return '';
  }

  function nameOf(element) {
    const selectors = ['.ls-project-card__title-text', '.ls-project-card__title',
      '.ls-project-card__name', '[class*="project-card__title"]', 'h2', 'h3', 'h4'];
    for (const selector of selectors) {
      const title = element.querySelector(selector);
      if (!title) continue;
      const text = (title.getAttribute('title') || title.textContent || '').replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
    return (element.getAttribute('data-project-name') || '').replace(/\s+/g, ' ').trim();
  }

  function readPageProjects() {
    const cards = [...document.querySelectorAll(CARD_SELECTOR)];
    const projects = projectsOf(cards.filter(isVisible).map(card => ({id: idOf(card), name: nameOf(card)})));
    const current = location.pathname.match(/\/projects\/([1-9]\d*)(?:\/|$)/);
    return projects.length || !current ? projects : [{ id: current[1], name: document.querySelector('.ls-project__title')?.textContent?.trim() || '' }];
  }

  function displayName(project) { return project.name || '未读取名称（请打开所在页）'; }
  function selected(projects) {
    const excluded = new Set(state.excluded);
    return projects.filter(project => !excluded.has(project.id));
  }
  function activeProjects() { return view === 'page' ? pageProjects : state.projects; }
  function formatted(ids) { return 'idlist = [' + ids.join(', ') + ']'; }

  function selectionKey() {
    return JSON.stringify([location.pathname + location.search, view,
      selected(activeProjects()).map(project => project.id)]);
  }

  function clearStatistics() {
    const previous = statistics;
    statistics = null;
    statisticsKey = '';
    if (previous && previous.running) previous.controller.abort();
    updateDashboardActions();
  }

  function apiError(message, options = {}) { return Object.assign(new Error(message), options); }

  function countValue(value) {
    const number = typeof value === 'number' ? value
      : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
    return Number.isSafeInteger(number) && number >= 0 ? number : null;
  }

  function parseProjectSummary(body, id) {
    const list = Array.isArray(body) ? body : body && Array.isArray(body.results) ? body.results : [body];
    if (list.length !== 1 || !list[0] || String(list[0].id) !== String(id)) {
      throw apiError('项目汇总 ID 不匹配或未返回唯一项目');
    }
    const data = list[0];
    const total = countValue(data.task_number);
    let done = countValue(data.num_tasks_with_annotations);
    if (total === null) throw apiError('缺少有效字段 task_number');
    if (done === null) throw apiError('缺少有效字段 num_tasks_with_annotations（已标注）');
    // 平台偶尔把已标注计得比总任务数还多（重复标注等）。按总任务数计入并保留原始值，
    // 否则一个项目异常就会让整周读取失败、什么都存不下来。
    const doneRaw = done;
    const doneNote = done > total ? `已标注数 ${done} 大于总任务数 ${total}，已按总任务数计入` : '';
    if (done > total) done = total;
    let reviewed = countValue(data.reviewed_count);
    const reviewError = reviewed === null || reviewed > total ? '缺少有效的 reviewed_count（已审核）' : '';
    if (reviewError) reviewed = null;
    const rejectKeys = ['review_rejected_count', 'review_reject_count', 'review_rejected', 'rejected_count'];
    const rejectKey = rejectKeys.find(key => data[key] !== undefined && data[key] !== null);
    let rejected = countValue(rejectKey ? data[rejectKey] : null);
    if (reviewed === null || rejected === null || rejected > reviewed) rejected = null;
    return {total, done, doneRaw, doneNote, reviewed, rejected, accepted: rejected === null ? null : reviewed - rejected,
      reviewError, name: typeof data.title === 'string' ? data.title.replace(/\s+/g, ' ').trim() : ''};
  }

  function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T12:00:00');
    return Number.isFinite(date.getTime()) && dateKey(date) === value;
  }

  function scopeOf(snapshot) {
    return JSON.stringify([snapshot.workspace, snapshot.rows.map(row => row.id).sort()]);
  }

  function loadSnapshots() {
    try {
      const items = readStorage(SNAPSHOT_KEY, []);
      if (!Array.isArray(items)) return [];
      return items.filter(item => item && item.schema === 1 && validDate(item.date)
        && typeof item.workspace === 'string' && /^\/workspaces\/[^/]+\/projects\/?$/.test(item.workspace)
        && typeof item.collectedAt === 'string' && Number.isFinite(Date.parse(item.collectedAt))
        && Array.isArray(item.rows) && item.rows.length && validIds(item.rows.map(row => row && row.id)).length === item.rows.length
        && item.rows.every(row => row && typeof row.id === 'string'
          && ['total', 'done', 'reviewed'].every(key => typeof row[key] === 'number' && countValue(row[key]) !== null)
          && row.done <= row.total && row.reviewed <= row.total));
    } catch (_) { return []; }
  }

  function makeSnapshot(report, date) {
    if (!validDate(date)) throw apiError('请选择有效的报告日期');
    const totals = reportTotals(report);
    if (report.running || report.reason || !totals.success || totals.failed || totals.pending) {
      throw apiError('统计不完整，请查询全部项目后再保存快照');
    }
    if (totals.reviewMissing) throw apiError('审核数据不完整，暂不能保存完整快照');
    return {schema: 1, date, workspace: report.workspace, scope: report.scope,
      startedAt: report.startedAt, collectedAt: report.collectedAt,
      rows: report.projects.map(project => {
        const row = report.rows.get(project.id);
        return {id: project.id, name: row.name || displayName(project), total: row.total, done: row.done,
          reviewed: row.reviewed, accepted: row.accepted, rejected: row.rejected};
      })};
  }

  function snapshotTotals(snapshot) {
    return snapshot.rows.reduce((sum, row) => ({total: sum.total + row.total,
      done: sum.done + row.done, reviewed: sum.reviewed + row.reviewed}), {total: 0, done: 0, reviewed: 0});
  }

  function compareSnapshot(current, history) {
    const key = scopeOf(current);
    const baseline = history.filter(item => item.date < current.date && scopeOf(item) === key)
      .sort((a, b) => b.date.localeCompare(a.date) || b.collectedAt.localeCompare(a.collectedAt))[0];
    if (!baseline) return null;
    const now = snapshotTotals(current), previous = snapshotTotals(baseline);
    return {baseline, total: now.total - previous.total, done: now.done - previous.done,
      reviewed: now.reviewed - previous.reviewed};
  }

  function storeSnapshot(snapshot) {
    const key = scopeOf(snapshot);
    const items = loadSnapshots().filter(item => item.date !== snapshot.date || scopeOf(item) !== key);
    items.push(snapshot);
    if (typeof GM_setValue === 'function') GM_setValue(SNAPSHOT_KEY, items);
    else sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(items));
  }

  function signed(number) { return (number > 0 ? '+' : '') + number.toLocaleString('en-US'); }
  function percent(count, total) { return count === null ? '—' : (total ? count / total * 100 : 0).toFixed(2) + '%'; }
  function printable(value) { return value === null ? '—' : String(value); }
  function collectionTime(report) {
    return report.collectedAt ? new Date(report.collectedAt).toLocaleString('zh-CN', {hour12: false}) : '统计中';
  }

  function waitForRetry(ms, signal) {
    return new Promise((resolve, reject) => {
      const cancel = () => { clearTimeout(timer); reject(apiError('已取消', {cancelled: true})); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
      signal.addEventListener('abort', cancel, {once: true});
      if (signal.aborted) { signal.removeEventListener('abort', cancel); cancel(); }
    });
  }

  async function projectData(id, signal) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) throw apiError('已取消', {cancelled: true});
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener('abort', cancel, {once: true});
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 20000);
      try {
        const response = await fetch('/api/projects?ids=' + encodeURIComponent(id) + '&page_size=1', {
          method: 'GET', credentials: 'same-origin', headers: {Accept: 'application/json'},
          signal: controller.signal, cache: 'no-store',
        });
        if (response.status === 401 || response.redirected) {
          throw apiError('登录已失效，请刷新页面并重新登录后再统计。', {auth: true});
        }
        if (!response.ok) {
          throw apiError('HTTP ' + response.status + (response.status === 403 ? '，无权访问该项目' : ''),
            {retryable: [429, 500, 502, 503, 504].includes(response.status)});
        }
        if (!/json/i.test(response.headers.get('content-type') || '')) {
          throw apiError('接口未返回项目数据，请检查登录状态后重试。', {auth: true});
        }
        return parseProjectSummary(await response.json(), id);
      } catch (error) {
        if (signal.aborted) throw apiError('已取消', {cancelled: true});
        if (timedOut) error = apiError('请求超时（20 秒）', {retryable: true});
        else if (error instanceof TypeError) error = apiError('网络连接失败', {retryable: true});
        else if (error instanceof SyntaxError) error = apiError('接口返回的数据无法解析');
        if (!error.retryable || attempt === 2) throw error;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
      }
      await waitForRetry(500 * (2 ** attempt), signal);
    }
  }

  function reportTotals(report) {
    const rows = [...report.rows.values()];
    const success = rows.filter(row => !row.error);
    const total = success.reduce((sum, row) => sum + row.total, 0);
    const done = success.reduce((sum, row) => sum + row.done, 0);
    const reviews = success.filter(row => row.reviewed !== null);
    const reviewMissing = success.length - reviews.length;
    const reviewed = reviewMissing ? null : reviews.reduce((sum, row) => sum + row.reviewed, 0);
    const accepted = success.some(row => row.accepted === null) ? null : success.reduce((sum, row) => sum + row.accepted, 0);
    const rejected = success.some(row => row.rejected === null) ? null : success.reduce((sum, row) => sum + row.rejected, 0);
    return {total, done, remain: total - done, progress: total ? done / total * 100 : 0,
      reviewed, accepted, rejected, reviewMissing, reviewProgress: reviewed === null ? null : total ? reviewed / total * 100 : 0,
      success: success.length, failed: rows.length - success.length,
      pending: report.projects.length - rows.length};
  }

  function reportHeading(report, totals) {
    if (report.running) return `正在统计 ${report.rows.size}/${report.projects.length} 个项目`;
    if (report.reason) return `部分汇总 · ${report.reason}`;
    return totals.failed || totals.pending || totals.reviewMissing ? '部分汇总（请核对缺失数据）' : '统计完成';
  }

  function reportText(report) {
    const totals = reportTotals(report);
    const date = report.date || weeklyDate;
    const lines = [`项目周报 · ${date}`, reportHeading(report, totals), `采集时间: ${collectionTime(report)}`,
      `范围: ${report.scope}勾选的 ${report.projects.length} 个项目`,
      `成功 ${totals.success} 个，失败 ${totals.failed} 个，未查询 ${totals.pending} 个`];
    if (totals.success) {
      lines.push(`总任务数: ${totals.total} | 已标注: ${totals.done} | 未标注: ${totals.remain}`);
      lines.push(`已审核（含驳回）: ${printable(totals.reviewed)} | 审核通过: ${printable(totals.accepted)} | 审核驳回: ${printable(totals.rejected)}`);
      lines.push(`标注进度: ${totals.progress.toFixed(2)}% | 审核进度: ${percent(totals.reviewed, totals.total)}`);
      if (totals.reviewMissing) lines.push(`审核字段缺失或无效: ${totals.reviewMissing} 个项目，审核汇总显示 —。`);
    }
    else lines.push('未取得有效项目数据，没有可用的汇总结果。');
    try {
      const comparison = compareSnapshot(makeSnapshot(report, date), loadSnapshots());
      if (comparison) lines.push(`较 ${comparison.baseline.date} 净变化: 总任务 ${signed(comparison.total)}，已标注 ${signed(comparison.done)}，已审核 ${signed(comparison.reviewed)}（同一组项目）`);
      else lines.push('暂无同一组项目的更早快照；保存本期快照作为后续对比基准。');
    } catch (_) { lines.push('数据不完整，暂不计算快照净变化。'); }
    lines.push('口径：已审核含通过与驳回；两类进度均以总任务数为分母。报告日期不改变实际采集时点，净变化不等于处理工作量。');
    lines.push('');
    for (const project of report.projects) {
      const row = report.rows.get(project.id);
      const name = row && row.name || displayName(project);
      const detail = !row ? '未查询' : row.error ? '失败: ' + row.error
        : `总任务数: ${row.total}, 已标注: ${row.done}, 已审核（含驳回）: ${printable(row.reviewed)}, 审核通过: ${printable(row.accepted)}, 审核驳回: ${printable(row.rejected)}, 标注进度: ${percent(row.done, row.total)}, 审核进度: ${percent(row.reviewed, row.total)}`;
      lines.push(`${name} | ID ${project.id} | ${detail}`);
    }
    return lines.join('\n');
  }

  function renderStatistics() {
    const report = statistics;
    const container = panel.querySelector('[data-statistics]');
    panel.querySelector('[data-action="stats"]').disabled = Boolean(report && report.running);
    panel.querySelector('[data-action="stats"]').textContent = report && report.running
      ? `统计中 ${report.rows.size}/${report.projects.length}…` : `统计所选项目（${selected(activeProjects()).length}）`;
    panel.querySelector('[data-action="stop"]').hidden = !report || !report.running;
    panel.classList.toggle('has-statistics', Boolean(report));
    if (!report) {
      if (container.childElementCount) container.replaceChildren();
      container.hidden = true;
    } else {
      container.hidden = false;
      if (!container.childElementCount) {
        container.innerHTML = `<div data-stats-summary aria-label="项目统计汇总">
          <div class="stats-heading" data-stats-heading></div><p data-stats-note></p>
          <button type="button" data-action="copy-report">复制周报</button>
          <div class="stats-grid"><div><span>总任务数</span><b data-metric="total"></b></div><div><span>已标注</span><b data-metric="done"></b></div><div><span title="包含通过与驳回">已审核</span><b data-metric="reviewed"></b></div><div><span>未标注</span><b data-metric="remain"></b></div><div><span>标注进度</span><b data-metric="progress"></b></div><div><span>审核进度</span><b data-metric="reviewProgress"></b></div></div>
          <p class="stats-help" data-review-detail></p>
          <span class="stats-help">标注进度</span><progress max="100" value="0" aria-label="所选项目总进度"></progress>
          <span class="stats-help">审核进度（含驳回）</span><progress data-review-progress max="100" value="0" aria-label="所选项目审核进度"></progress>
          <p class="stats-help" data-stats-help></p>
          <details data-report-detail><summary>查看 / 手动复制统计报告</summary><textarea readonly aria-label="项目统计报告"></textarea></details>
        </div>`;
      }
      const totals = reportTotals(report);
      const summary = container.querySelector('[data-stats-summary]');
      summary.dataset.phase = report.running ? 'running' : 'complete';
      summary.classList.toggle('is-partial', Boolean(report.reason || totals.failed));
      const set = (selector, text) => {
        const element = summary.querySelector(selector);
        if (element.textContent !== text) element.textContent = text;
      };
      set('[data-stats-heading]', reportHeading(report, totals));
      set('[data-stats-note]', `${report.scope}勾选 ${report.projects.length} 个 · 成功 ${totals.success} · 失败 ${totals.failed} · ${report.running ? '待完成' : '未查询'} ${totals.pending}${totals.reviewMissing ? ` · 审核未知 ${totals.reviewMissing}` : ''}`);
      for (const field of ['total', 'done', 'remain', 'progress', 'reviewed', 'reviewProgress']) {
        const value = totals[field] === null ? '—' : ['progress', 'reviewProgress'].includes(field) ? totals[field].toFixed(2) + '%'
          : totals[field].toLocaleString('en-US');
        set(`[data-metric="${field}"]`, totals.success ? value : '—');
      }
      set('[data-review-detail]', `审核通过 ${totals.success ? printable(totals.accepted) : '—'} · 审核驳回 ${totals.success ? printable(totals.rejected) : '—'}`);
      const progress = summary.querySelector('progress');
      progress.value = totals.progress;
      const reviewProgress = summary.querySelector('[data-review-progress]');
      if (totals.reviewProgress === null) reviewProgress.removeAttribute('value');
      else reviewProgress.value = totals.reviewProgress;
      set('[data-stats-help]', report.running ? '正在读取，数字会随请求完成更新。'
        : !totals.success ? '没有可用汇总，请查看项目行中的失败原因或重新统计。'
        : totals.failed || totals.pending || totals.reviewMissing ? '部分数据不完整；审核未知不计为零，暂不能保存完整快照。'
        : '标注与审核进度均除以总任务数；审核包含通过和驳回。');
      summary.querySelector('[data-action="copy-report"]').disabled = report.running;
      const reportArea = summary.querySelector('textarea');
      const text = reportText(report);
      if (reportArea.value !== text) reportArea.value = text;
    }
    for (const element of panel.querySelectorAll('[data-project-row]')) {
      const row = report && report.rows.get(element.dataset.projectRow);
      const included = report && report.projects.some(project => project.id === element.dataset.projectRow);
      const text = !included ? '' : !row ? report.running ? '等待统计…' : '未查询'
        : row.error ? '失败: ' + row.error : `总数 ${row.total} · 已标注 ${row.done}（${percent(row.done, row.total)}） · 已审核 ${printable(row.reviewed)}（${percent(row.reviewed, row.total)}）${row.reviewError ? ' · 审核字段缺失或无效' : ''}${row.doneNote ? ' · ' + row.doneNote : ''}`;
      const target = element.querySelector('[data-project-stats]');
      if (target.textContent !== text) target.textContent = text;
      target.hidden = !text;
      target.classList.toggle('has-error', Boolean(row && row.error));
    }
    renderWeekly();
    updateDashboardActions();
  }

  function scopeHistory() {
    const workspace = workspacePath();
    const rows = selected(activeProjects()).map(project => ({id: project.id}));
    const key = scopeOf({workspace, rows});
    return loadSnapshots().filter(item => scopeOf(item) === key)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  function snapshotReport(snapshot) {
    return {...snapshot, projects: snapshot.rows.map(row => ({id: row.id, name: row.name})),
      rows: new Map(snapshot.rows.map(row => [row.id, row])), running: false, reason: ''};
  }

  function renderWeekly() {
    const save = panel.querySelector('[data-action="save-snapshot"]');
    const comparison = panel.querySelector('[data-weekly-comparison]');
    let message = '每周五选好项目后统计，再保存本期快照。首次保存作为后续对比基准。';
    save.disabled = true;
    if (statistics && !statistics.running) {
      try {
        const current = makeSnapshot(statistics, weeklyDate);
        save.disabled = false;
        const change = compareSnapshot(current, loadSnapshots());
        message = change ? `较 ${change.baseline.date} 净变化：标注 ${signed(change.done)} · 审核 ${signed(change.reviewed)} · 总任务 ${signed(change.total)}`
          : '暂无同一组项目的更早快照。保存本期，作为后续对比基准。';
      } catch (error) { message = error.message; }
    }
    if (comparison.textContent !== message) comparison.textContent = message;
    const history = scopeHistory();
    const signature = JSON.stringify(history);
    if (signature !== historySignature) {
      historySignature = signature;
      const select = panel.querySelector('[data-history-select]');
      const previous = select.value;
      select.replaceChildren();
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = history.length ? '选择日期查看已存快照' : '此组项目尚无快照';
      select.append(placeholder);
      for (const snapshot of history) {
        const option = document.createElement('option');
        option.value = snapshot.date;
        option.textContent = `${snapshot.date} · ${snapshot.rows.length} 个项目`;
        select.append(option);
      }
      select.value = history.some(item => item.date === previous) ? previous : '';
      updateHistoryPreview();
    }
  }

  function updateHistoryPreview() {
    const date = panel.querySelector('[data-history-select]').value;
    const snapshot = scopeHistory().find(item => item.date === date);
    const preview = panel.querySelector('[aria-label="历史快照报告"]');
    preview.hidden = !snapshot;
    preview.value = snapshot ? reportText(snapshotReport(snapshot)) : '';
  }

  function saveWeeklySnapshot() {
    try {
      if (!statistics) throw apiError('请先统计当前项目');
      const snapshot = makeSnapshot(statistics, weeklyDate);
      storeSnapshot(snapshot);
      renderWeekly();
      notify(`已保存 ${weeklyDate} 本期快照（${snapshot.rows.length} 个项目）；同日期、同一组项目再次保存会更新。`);
    } catch (error) { notify('快照未保存：' + error.message); }
  }

  async function startStatistics() {
    if (statistics?.running || reviewTools?.isBusy() || weeklyBoard?.isBusy()) return;
    syncProjects();
    const projects = selected(activeProjects()).map(project => ({...project}));
    clearStatistics();
    if (!projects.length) { render(); notify('请先勾选需要统计的项目。'); return; }
    const report = {key: selectionKey(), scope: view === 'page' ? '本页项目' : '累计项目',
      date: weeklyDate, workspace: workspacePath(), startedAt: new Date().toISOString(), collectedAt: '',
      projects, rows: new Map(), running: true, controller: new AbortController(), reason: ''};
    statistics = report;
    statisticsKey = report.key;
    let next = 0;
    notify(`正在统计${report.scope}中勾选的 ${projects.length} 个项目…`);
    renderStatistics();
    async function worker() {
      while (statistics === report && !report.controller.signal.aborted && next < projects.length) {
        const project = projects[next++];
        try {
          const row = await projectData(project.id, report.controller.signal);
          if (statistics !== report || report.controller.signal.aborted) return;
          report.rows.set(project.id, row);
        } catch (error) {
          if (statistics !== report || report.controller.signal.aborted) return;
          report.rows.set(project.id, {error: error.message});
          if (error.auth) { report.reason = '登录状态失效'; report.controller.abort(); }
        }
        if (statistics === report) renderStatistics();
      }
    }
    await Promise.all([worker(), worker()]);
    if (statistics !== report) return;
    if (report.key !== selectionKey()) { clearStatistics(); render(); return; }
    report.running = false;
    report.collectedAt = new Date().toISOString();
    renderStatistics();
    const totals = reportTotals(report);
    notify(`${reportHeading(report, totals)}：成功 ${totals.success}/${projects.length} 个项目。`);
  }

  async function copyReport() {
    if (!statistics || statistics.running) return;
    const text = reportText(statistics);
    try {
      if (typeof GM_setClipboard === 'function') GM_setClipboard(text, 'text');
      else await navigator.clipboard.writeText(text);
      notify('已复制本期周报：含项目明细、两类进度及可用的快照净变化。');
    } catch (_) {
      panel.querySelector('[data-report-detail]').open = true;
      const textarea = panel.querySelector('[aria-label="项目统计报告"]');
      textarea.focus();
      textarea.select();
      notify('自动复制失败，统计报告已选中，请按 Ctrl+C / Command+C。');
    }
  }

  function notify(message) {
    const status = panel.querySelector('[data-status]');
    if (status.textContent !== message) status.textContent = message;
  }

  function render() {
    if (statistics && statisticsKey !== selectionKey()) clearStatistics();
    const projects = activeProjects();
    const kept = selected(projects);
    const text = `${view === 'page' ? '本页' : '累计'} ${projects.length} 个 · 保留 ${kept.length} 个 · 已剔除 ${projects.length - kept.length} 个`;
    const count = panel.querySelector('[data-count]');
    if (count.textContent !== text) count.textContent = text;
    for (const mode of ['page', 'saved']) {
      const tab = panel.querySelector(`[data-action="tab-${mode}"]`);
      const label = `${mode === 'page' ? '本页项目' : '累计项目'} (${mode === 'page' ? pageProjects.length : state.projects.length})`;
      if (tab.textContent !== label) tab.textContent = label;
      tab.setAttribute('aria-selected', String(mode === view));
    }
    const list = panel.querySelector('[data-project-list]');
    const signature = JSON.stringify([view, projects]);
    if (signature !== listSignature) {
      listSignature = signature;
      const scrollTop = list.scrollTop;
      const fragment = document.createDocumentFragment();
      for (const project of projects) {
        const row = document.createElement('div');
        row.className = 'id-row';
        row.dataset.projectRow = project.id;
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.dataset.selectId = project.id;
        checkbox.setAttribute('aria-label', `保留 ${displayName(project)}，ID ${project.id}`);
        const info = document.createElement('span');
        info.className = 'id-info';
        const name = document.createElement('span');
        name.className = 'id-name';
        name.textContent = displayName(project);
        const id = document.createElement('span');
        id.className = 'id-number';
        id.textContent = `ID ${project.id}`;
        const stats = document.createElement('span');
        stats.dataset.projectStats = '';
        stats.hidden = true;
        info.append(name, id, stats);
        label.append(checkbox, info);
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.action = 'exclude';
        button.dataset.project = project.id;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'id-remove';
        remove.dataset.action = 'remove';
        remove.dataset.project = project.id;
        remove.textContent = '×';
        remove.title = `从累计清单删除「${displayName(project)}」`;
        remove.setAttribute('aria-label', `从累计清单删除项目 ${project.id}`);
        const actions = document.createElement('span');
        actions.className = 'id-row-actions';
        actions.append(button, remove);
        row.append(label, actions);
        fragment.appendChild(row);
      }
      if (!projects.length) {
        const empty = document.createElement('p');
        empty.className = 'id-empty';
        empty.textContent = view === 'page' ? '等待项目卡片加载。' : '还没有累计项目，先勾选本页项目，再点「累计本页」。';
        fragment.appendChild(empty);
      }
      list.replaceChildren(fragment);
      list.scrollTop = scrollTop;
    }
    const excluded = new Set(state.excluded);
    const accumulatedIds = new Set(state.projects.map(project => project.id));
    for (const row of list.querySelectorAll('[data-project-row]')) {
      const project = projects.find(project => project.id === row.dataset.projectRow);
      row.hidden = !matchesSearch(project);
      const isExcluded = excluded.has(row.dataset.projectRow);
      row.classList.toggle('is-excluded', isExcluded);
      row.querySelector('input').checked = !isExcluded;
      const button = row.querySelector('[data-action="exclude"]');
      const label = isExcluded ? '恢复' : '剔除';
      if (button.textContent !== label) button.textContent = label;
      button.setAttribute('aria-label', `${label}项目 ${row.dataset.projectRow}`);
      const remove = row.querySelector('[data-action="remove"]');
      const accumulated = view === 'saved' || accumulatedIds.has(row.dataset.projectRow);
      if (remove.hidden !== !accumulated) remove.hidden = !accumulated;
    }
    const excludedSaved = view === 'saved' ? state.projects.filter(project => excluded.has(project.id)).length : 0;
    const purgeButton = panel.querySelector('[data-action="purge"]');
    purgeButton.hidden = !excludedSaved;
    purgeButton.textContent = `删除已剔除（${excludedSaved}）`;
    purgeButton.setAttribute('aria-label', `删除 ${excludedSaved} 个已剔除的项目`);
    panel.querySelector('.id-clear-inline').hidden = view !== 'saved' || !state.projects.length;
    const textarea = panel.querySelector('[aria-label="项目 ID 复制结果"]');
    const result = formatted(kept.map(project => project.id));
    if (textarea.value !== result) textarea.value = result;
    const matched = projects.filter(matchesSearch).length;
    panel.querySelector('[data-search-note]').textContent = projectSearch.trim() ? `显示 ${matched} / ${projects.length} 个；共选中 ${kept.length} 个（含搜索外项目）` : `已选 ${kept.length} 个项目；周报另延续上周未完成项目`;
    const noMatch = panel.querySelector('[data-no-match]'); noMatch.hidden = !projects.length || matched > 0;
    reviewTools?.setProjects(kept.map(project => ({project_id: project.id, project_name: project.name})), selectionKey());
    weeklyBoard?.setScope({workspace:workspacePath(),selected:kept.map(project=>({...project})),excluded:[...state.excluded],context:selectionKey()});
    renderStatistics();
  }

  async function copy(ids, label) {
    if (!ids.length) { notify('没有勾选项目，请先勾选需要的项目；累计清单为空时先累计本页。'); return; }
    const text = formatted(ids);
    panel.querySelector('[aria-label="项目 ID 复制结果"]').value = text;
    try {
      if (typeof GM_setClipboard === 'function') GM_setClipboard(text, 'text');
      else await navigator.clipboard.writeText(text);
      notify(`已复制${label} ${ids.length} 个项目 ID。`);
    } catch (_) {
      panel.querySelector('[data-id-detail]').open = true;
      const textarea = panel.querySelector('[aria-label="项目 ID 复制结果"]');
      textarea.focus();
      textarea.select();
      notify('自动复制失败，ID 已选中，请按 Ctrl+C / Command+C。');
    }
  }

  function setSelected(id, keep) {
    const excluded = new Set(state.excluded);
    if (keep) excluded.delete(id);
    else excluded.add(id);
    state.excluded = [...excluded];
    saveState();
  }

  function syncProjects() {
    pageProjects = readPageProjects();
    const names = new Map(pageProjects.filter(project => project.name).map(project => [project.id, project.name]));
    let changed = false;
    state.projects = state.projects.map(project => {
      const name = names.get(project.id);
      if (!name || name === project.name) return project;
      changed = true;
      return {id: project.id, name};
    });
    if (changed) saveState();
  }

  function positionPanel() {
    if (!panel || !panelOpen) return;
    const bottom = launcher && launcher.isConnected ? launcher.getBoundingClientRect().bottom : 84;
    const top = panelMaximized ? 18 : Math.min(Math.max(18, Math.ceil(bottom + 8)), Math.max(18, window.innerHeight - 278));
    const availableWidth = Math.max(1, window.innerWidth - 36);
    const availableHeight = Math.max(1, window.innerHeight - top - 18);
    const width = Math.min(availableWidth, panelMaximized ? availableWidth : panelSize ? panelSize.width : 1080);
    const height = Math.min(availableHeight, panelMaximized ? availableHeight : panelSize ? panelSize.height : 700);
    const preferredLeft = !panelMaximized && panelSize ? panelSize.left : (window.innerWidth - width) / 2;
    const left = Math.max(18, Math.min(preferredLeft, window.innerWidth - width - 18));
    for (const [key, value] of Object.entries({top, left, width, height})) {
      const cssValue = Math.round(value) + 'px';
      if (panel.style[key] !== cssValue) panel.style[key] = cssValue;
    }
    panel.classList.toggle('is-compact', width < 820);
    const maximize = panel.querySelector('[data-action="maximize"]');
    maximize.textContent = panelMaximized ? '还原' : '最大化';
    maximize.setAttribute('aria-pressed', String(panelMaximized));
    const handle = panel.querySelector('[data-panel-resize]');
    handle.hidden = panelMaximized;
    handle.setAttribute('aria-valuetext', `${Math.round(width)} × ${Math.round(height)} 像素`);
  }

  function resizePanel(width, height, left) {
    const bounds = panel.getBoundingClientRect();
    const maxWidth = Math.max(1, window.innerWidth - 36);
    const maxHeight = Math.max(1, window.innerHeight - bounds.top - 18);
    panelSize = {
      width: Math.min(maxWidth, Math.max(Math.min(560, maxWidth), width)),
      height: Math.min(maxHeight, Math.max(Math.min(360, maxHeight), height)),
      left,
    };
    panelMaximized = false;
    saveUiPrefs();
    positionPanel();
  }

  function applyPanelVisibility() {
    if (panel && panel.hidden !== !panelOpen) panel.hidden = !panelOpen;
    if (launcher) {
      const expanded = String(panelOpen);
      if (launcher.getAttribute('aria-expanded') !== expanded) launcher.setAttribute('aria-expanded', expanded);
      launcher.classList.toggle('is-open', panelOpen);
    }
    positionPanel();
  }

  function setPanelOpen(open, returnFocus = false) {
    panelOpen = open;
    applyPanelVisibility();
    if (open) panel.querySelector('[data-action="close"]').focus({preventScroll: true});
    else if (returnFocus && launcher && launcher.isConnected) launcher.focus({preventScroll: true});
  }

  function mountLauncher() {
    const header = document.querySelector('.ls-projects-page__title-container');
    const toolbar = header && header.querySelector('.ovw-toolbar');
    const host = toolbar || header && header.querySelector('.ls-projects-page__filter-container') || header;
    if (!host) {
      launcher?.remove();
      setPanelOpen(false);
      return;
    }
    if (!launcher) {
      launcher = document.createElement('button');
      launcher.id = LAUNCHER_ID;
      launcher.type = 'button';
      launcher.className = 'ovw-toolbar__btn';
      launcher.title = '打开项目进度、周报看板、历史通过率与全部评论';
      launcher.setAttribute('aria-controls', PANEL_ID);
      launcher.setAttribute('aria-expanded', 'false');
      launcher.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" d="M2 2v12h12M5 10V7m4 3V4m4 6V6"/></svg><span>统计数据</span>';
      launcher.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        refresh();
        if (launcher.isConnected) setPanelOpen(!panelOpen);
      });
    }
    // 页面重挂可能留下无事件的 DOM 副本，始终复用持有事件的唯一按钮。
    document.querySelectorAll('#' + LAUNCHER_ID).forEach(element => {
      if (element !== launcher) element.remove();
    });
    const hiddenButton = toolbar && toolbar.querySelector('[data-suite-tool="hidden-cards"]');
    if (hiddenButton && hiddenButton.parentElement === host) {
      if (hiddenButton.nextElementSibling !== launcher) hiddenButton.after(launcher);
    } else if (launcher.parentElement !== host) {
      const popover = toolbar && [...toolbar.children].find(element => element.classList.contains('ovw-toolbar__panel'));
      host.insertBefore(launcher, popover || null);
    }
    applyPanelVisibility();
  }

  function createPanel() {
    reviewTools?.dispose(); reviewTools = null;
    listSignature = '';
    historySignature = '';
    panel = document.createElement('section');
    panel.id = PANEL_ID;
    panel.dataset.i360Combined = 'true';
    panel.hidden = !panelOpen;
    panel.setAttribute('aria-label', '项目统计数据');
    panel.innerHTML = `
      <style>
        #${LAUNCHER_ID}{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex-shrink:0;height:32px;padding:0 12px;margin-left:8px;border:1px solid #d9d9d9;border-radius:6px;background:#fff;color:rgba(0,0,0,.88);cursor:pointer;font:13px/1 system-ui,sans-serif;white-space:nowrap}
        #${LAUNCHER_ID}:hover,#${LAUNCHER_ID}.is-open{color:#1677ff;border-color:#1677ff;background:#f6faff}
        #${LAUNCHER_ID}:focus-visible{outline:2px solid #1677ff;outline-offset:2px}
        #${PANEL_ID}{position:fixed;left:18px;top:92px;z-index:2147483000;display:flex;flex-direction:column;width:1080px;height:700px;max-width:calc(100vw - 36px);max-height:calc(100vh - 36px);overflow:hidden;box-sizing:border-box;padding:20px;background:#fff;color:#1e293b;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 10px 40px #0f172a30;font:14px/1.5 system-ui,sans-serif;text-align:left;color-scheme:light}
        #${PANEL_ID}[hidden]{display:none!important}
        #${PANEL_ID} *{box-sizing:border-box}
        #${PANEL_ID} strong{font-size:18px} #${PANEL_ID} p{margin:5px 0 9px}
        #${PANEL_ID} .stats-panel-body{display:grid;grid-template-columns:290px minmax(0,1fr);gap:20px;flex:1;min-height:0;margin-top:16px}
        #${PANEL_ID} .stats-project-column{display:flex;flex-direction:column;min-height:0;min-width:0}
        #${PANEL_ID} .stats-result-column{min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain;padding-left:20px;border-left:1px solid #e2e8f0}
        #${PANEL_ID} .dashboard-nav{position:sticky;top:0;background:#fff;z-index:4;padding-bottom:12px}
        #${PANEL_ID} .dashboard-exports{display:flex;justify-content:flex-end;gap:8px;margin-bottom:12px}
        #${PANEL_ID} [data-action="export-all"]{background:#2563eb;border-color:#2563eb;color:#fff;padding:8px 13px}
        #${PANEL_ID} [data-action="stop-all"]{color:#b45309;border-color:#e8cfa8;background:#fffaf0;padding:8px 13px}
        #${PANEL_ID} .tool-tabs{display:flex;gap:6px;border-bottom:1px solid #e2e8f0}
        #${PANEL_ID} .tool-tabs button{flex:1;border:0;border-bottom:3px solid transparent;background:#fff;border-radius:5px 5px 0 0;padding:10px 8px;white-space:nowrap}
        #${PANEL_ID} .tool-tabs button[aria-selected="true"]{background:#eff6ff;color:#1d4ed8;border-bottom-color:#2563eb;font-weight:600}
        #${PANEL_ID} [data-project-search]{width:100%;border:1px solid #cbd5e1;border-radius:7px;min-height:36px;padding:7px 10px;margin:10px 0 0;font:inherit;background:#fff;color:#1e293b}
        #${PANEL_ID} [data-search-note]{font-size:12px;color:#64748b;margin:8px 0}
        #${PANEL_ID} [data-no-match]{color:#b45309;font-size:12px;margin:6px 0}
        #${PANEL_ID} .collection-actions{display:flex;gap:7px;margin-top:10px;flex-wrap:wrap}
        #${PANEL_ID} .collection-actions button{flex:1;padding:7px 8px;white-space:nowrap}
        #${PANEL_ID} .manual-input{font-size:12px;color:#64748b;margin-top:10px}
        #${PANEL_ID} [data-project-input]{height:64px;border:1px solid #cbd5e1;border-radius:6px;padding:7px}
        #${PANEL_ID} [data-action="import"]{margin-top:6px;padding:6px 9px;color:#1d4ed8}
        #${PANEL_ID} .stats-panel-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-shrink:0;padding-top:12px;margin-top:12px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px}
        #${PANEL_ID} .stats-panel-footer>span{flex-shrink:0;white-space:nowrap}
        #${PANEL_ID} [data-panel-resize]{position:absolute;right:0;bottom:0;width:24px;height:24px;padding:0;border:0;border-radius:0 0 10px 0;background:transparent;cursor:nwse-resize;touch-action:none}
        #${PANEL_ID} [data-panel-resize]::after{content:'';position:absolute;right:5px;bottom:5px;width:10px;height:10px;background:repeating-linear-gradient(135deg,transparent 0 3px,#94a3b8 3px 4px)}
        #${PANEL_ID}.is-resizing{user-select:none}
        #${PANEL_ID} .id-buttons{display:grid;grid-template-columns:1fr 1fr;gap:7px}
        #${PANEL_ID} button{margin:0;padding:7px 5px;border:1px solid #cbd5e1;border-radius:6px;color:#1e293b;background:#f8fafc;cursor:pointer;font:inherit}
        #${PANEL_ID} [data-action="stats"]{flex:1;background:#2563eb;border-color:#2563eb;color:#fff;font-weight:600;padding:10px}
        #${PANEL_ID} button:disabled{opacity:.55;cursor:default}
        #${PANEL_ID} button:hover{filter:brightness(.95)}
        #${PANEL_ID} button:focus-visible,#${PANEL_ID} input:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
        #${PANEL_ID} .stats-panel-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-shrink:0;padding-bottom:16px;border-bottom:1px solid #e2e8f0}
        #${PANEL_ID} .stats-window-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}
        #${PANEL_ID} [data-action="maximize"]{padding:5px 10px;font-size:12px}
        #${PANEL_ID} [data-action="reset-size"]{padding:0;border:0;background:transparent;color:#2563eb;font-size:12px;margin-right:12px}
        #${PANEL_ID} [data-action="close"]{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-color:transparent;background:transparent;color:#64748b;font-size:22px;line-height:1}
        #${PANEL_ID} .id-tabs{display:flex;gap:4px;border-bottom:1px solid #e2e8f0;flex-shrink:0}
        #${PANEL_ID} .id-tabs button{flex:1;background:transparent;border:0;border-bottom:2px solid transparent;border-radius:0;padding:9px 4px;color:#64748b}
        #${PANEL_ID} .id-tabs button[aria-selected="true"]{border-bottom-color:#2563eb;color:#1d4ed8;font-weight:600}
        #${PANEL_ID} .id-selection-tools{display:flex;align-items:center;gap:12px;padding:12px 0;color:#64748b;font-size:12px;flex-shrink:0}
        #${PANEL_ID} .id-selection-tools button{border:0;background:transparent;padding:0;color:#2563eb;font-size:12px}
        #${PANEL_ID} [data-project-list]{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;border:1px solid #e2e8f0;border-radius:8px}
        #${PANEL_ID} .id-row{display:flex;align-items:center;gap:10px;padding:14px 12px;border-bottom:1px solid #f1f5f9;background:#fff}
        #${PANEL_ID} .id-row:last-child{border-bottom:0}
        #${PANEL_ID} .id-row label{display:flex;gap:9px;align-items:flex-start;flex:1;min-width:0;cursor:pointer;margin:0;padding:0;font:inherit;color:inherit}
        #${PANEL_ID} .id-row input{flex:0 0 15px;width:15px;height:15px;margin:3px 0 0;accent-color:#2563eb}
        #${PANEL_ID} .id-info{display:block;min-width:0}
        #${PANEL_ID} .id-name{display:block;font-weight:500;overflow-wrap:anywhere;white-space:normal}
        #${PANEL_ID} .id-number{display:block;margin-top:3px;font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;color:#64748b}
        #${PANEL_ID} [data-project-stats]{display:block;margin-top:5px;font-size:12px;color:#2563eb;overflow-wrap:anywhere}
        #${PANEL_ID} [hidden]{display:none!important}
        #${PANEL_ID} [data-project-stats].has-error{color:#b45309}
        #${PANEL_ID} .id-row button{flex:0 0 auto;padding:3px 7px;font-size:12px;background:transparent;color:#64748b;border-color:#e2e8f0}
        #${PANEL_ID} .id-row-actions{display:flex;gap:4px;flex:0 0 auto}
        #${PANEL_ID} .id-row .id-remove{padding:3px 6px;color:#b91c1c;border-color:#fecaca;line-height:1}
        #${PANEL_ID} .id-row .id-remove:hover{background:#fef2f2;border-color:#fca5a5}
        #${PANEL_ID} .id-selection-tools .id-clear-inline{color:#b91c1c}
        #${PANEL_ID} .id-row.is-excluded{background:#f8fafc}
        #${PANEL_ID} .is-excluded .id-name{color:#94a3b8;text-decoration:line-through}
        #${PANEL_ID} .is-excluded .id-number::after{content:' · 已剔除';font-family:system-ui,sans-serif}
        #${PANEL_ID} .is-excluded button{color:#2563eb}
        #${PANEL_ID} .id-empty{padding:16px 12px;color:#64748b}
        #${PANEL_ID} .stats-actions{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
        #${PANEL_ID} .weekly-tools{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 10px;font-size:12px}
        #${PANEL_ID} .weekly-tools label{display:flex;align-items:center;gap:6px;margin:0;font:inherit;color:inherit}
        #${PANEL_ID} .weekly-tools input{font:inherit;width:128px;min-height:30px;padding:3px 5px;border:1px solid #cbd5e1;border-radius:5px;background:white;color:#334155}
        #${PANEL_ID} [data-action="save-snapshot"]{flex:1;min-width:92px;padding:6px;font-size:12px}
        #${PANEL_ID} [data-weekly-comparison]{font-size:12px;margin:5px 0 0;color:#475569;overflow-wrap:anywhere}
        #${PANEL_ID} [data-history-select]{display:block;width:100%;font:inherit;padding:7px;border:1px solid #cbd5e1;border-radius:5px;margin-top:8px;background:white;color:#334155}
        #${PANEL_ID} .weekly-history{margin:12px 0;font-size:12px;color:#64748b}
        #${PANEL_ID} .week-toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 14px;margin:6px 0 2px;flex:none}
        #${PANEL_ID} .week-toolbar-group{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
        #${PANEL_ID} .week-field{display:flex;align-items:center;gap:6px;margin:0;font-size:12px;color:#475569;white-space:nowrap}
        #${PANEL_ID} .week-field select{max-width:260px;font:inherit;font-size:12px;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;color:#334155;background:#fff}
        #${PANEL_ID} .week-toolbar button{font-size:12px;padding:6px 10px;border-radius:6px;white-space:nowrap}
        #${PANEL_ID} .week-toolbar .week-primary{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:600}
        #${PANEL_ID} .week-toolbar .week-divider{flex:none;width:1px;height:18px;background:#e2e8f0}
        #${PANEL_ID} .week-meta{display:flex;align-items:baseline;gap:12px;flex:none;min-height:18px}
        #${PANEL_ID} .week-range{margin:0;font-size:12px;color:#64748b;flex:none;white-space:nowrap}
        #${PANEL_ID} [data-week-status]{font-size:12px;color:#475569;white-space:pre-wrap;overflow-wrap:anywhere;min-height:18px;margin:0;line-height:1.5;flex:1 1 auto;min-width:0;text-align:right}
        #${PANEL_ID} .week-help{font-size:12px;color:#64748b;line-height:1.6;margin:4px 0;flex:none}
        #${PANEL_ID} .week-notes{flex:none;font-size:12px;color:#64748b}
        #${PANEL_ID} .week-notes summary{cursor:pointer;list-style:none;padding:3px 0;color:#94a3b8;user-select:none}
        #${PANEL_ID} .week-notes summary::-webkit-details-marker{display:none}
        #${PANEL_ID} .week-notes summary::before{content:"▸ ";font-size:10px}
        #${PANEL_ID} .week-notes[open] summary::before{content:"▾ "}
        #${PANEL_ID} .week-notes p{margin:2px 0 0;line-height:1.6}
        #${PANEL_ID} .week-totals{display:flex;flex-wrap:wrap;gap:6px;padding:0;background:none;margin:0;font-size:12px;line-height:1.4;flex:none}
        #${PANEL_ID} .week-total{display:inline-flex;align-items:baseline;gap:6px;padding:4px 10px;border-radius:8px;background:#eff6ff;border:1px solid #dbeafe;color:#3b5b8c;white-space:nowrap}
        #${PANEL_ID} .week-total-label{color:#5b7ba8;font-size:11px}
        #${PANEL_ID} .week-total-hint{color:#b45309;font-size:11px;line-height:1}
        #${PANEL_ID} .week-note-mark{color:#b45309;font-weight:700;margin-left:2px;cursor:help}
        #${PANEL_ID} .week-total b{color:#1e3a8a;font-size:13px;font-variant-numeric:tabular-nums}
        #${PANEL_ID} .week-totals:empty{display:none}
        #${PANEL_ID} .week-filterbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0;flex:none}
        #${PANEL_ID} .week-search{flex:1 1 180px;min-width:130px;box-sizing:border-box;font:inherit;font-size:12px;padding:6px 10px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#1e293b}
        #${PANEL_ID} .week-search:focus{outline:none;border-color:#2563eb;box-shadow:0 0 0 3px #dbeafe}
        #${PANEL_ID} .week-chips{display:flex;flex-wrap:wrap;gap:4px}
        #${PANEL_ID} .week-chips button{font-size:11px;padding:4px 10px;border-radius:99px;border:1px solid #e2e8f0;background:#f8fafc;color:#475569;cursor:pointer;line-height:1.6}
        #${PANEL_ID} .week-chips button:hover:not(:disabled){border-color:#93c5fd;color:#1d4ed8}
        #${PANEL_ID} .week-chips button[aria-pressed="true"]{background:#2563eb;border-color:#2563eb;color:#fff;font-weight:600}
        #${PANEL_ID} .week-count{font-size:11px;color:#64748b;white-space:nowrap;margin-left:auto}
        #${PANEL_ID} .week-dormant{display:flex;align-items:center;gap:4px;font-size:11px;color:#64748b;white-space:nowrap;cursor:pointer}
        #${PANEL_ID} .week-dormant input{margin:0;width:12px;height:12px;accent-color:#2563eb}
        #${PANEL_ID} .week-dormant-mark{margin-left:6px;padding:1px 5px;border-radius:4px;background:#f1f5f9;color:#94a3b8;font-size:10px;font-weight:600;vertical-align:middle}
        #${PANEL_ID} .week-skipped{margin:0;font-size:11px;color:#64748b}
        #${PANEL_ID} .week-skipped summary{cursor:pointer;color:#94a3b8;list-style-position:inside}
        #${PANEL_ID} .week-skipped summary:hover{color:#475569}
        #${PANEL_ID} .week-skipped p{margin:2px 0 0;line-height:1.5;word-break:break-all}
        #${PANEL_ID} [data-week-board]{position:relative}
        #${PANEL_ID} .week-group-editor{padding:7px 12px;margin:0;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;flex:none;align-self:flex-start}
        #${PANEL_ID} .week-group-editor>summary{font-weight:600;color:#1d4ed8;cursor:pointer;list-style:none;display:inline-flex;align-items:center;gap:5px}
        #${PANEL_ID} .week-group-editor>summary::-webkit-details-marker{display:none}
        #${PANEL_ID} .week-group-editor>summary::before{content:"▸";font-size:10px}
        #${PANEL_ID} .week-group-editor[open]>summary::before{content:"▾"}
        #${PANEL_ID} .week-group-editor[open]{position:absolute;z-index:30;top:50%;left:50%;transform:translate(-50%,-50%);width:min(460px,calc(100% - 24px));max-height:min(620px,calc(100% - 24px));overflow:auto;overscroll-behavior:contain;box-shadow:0 16px 40px rgba(15,23,42,.2),0 2px 8px rgba(15,23,42,.08);border-color:#93c5fd}
        #${PANEL_ID} .week-group-fields{display:flex;flex-wrap:wrap;gap:10px;margin:8px 0}
        #${PANEL_ID} .week-group-fields label{display:flex;flex-direction:column;gap:5px;flex:1;min-width:180px;font-size:12px}
        #${PANEL_ID} .week-group-fields select,#${PANEL_ID} .week-group-fields input{box-sizing:border-box;width:100%;font:inherit;padding:6px;border:1px solid #cbd5e1;border-radius:5px;background:#fff;color:#334155}
        #${PANEL_ID} .week-group-search{display:flex;gap:7px;margin:6px 0}
        #${PANEL_ID} .week-group-search input{flex:1;min-width:0;box-sizing:border-box;font:inherit;font-size:12px;padding:6px 9px;border:1px solid #cbd5e1;border-radius:5px;background:#fff;color:#334155}
        #${PANEL_ID} .week-group-selection{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;font-size:12px;color:#64748b}
        #${PANEL_ID} .week-group-selection>div{display:flex;flex-wrap:wrap;gap:6px}
        #${PANEL_ID} .week-group-search button,#${PANEL_ID} .week-group-selection button{flex:none;font-size:12px;padding:4px 8px}
        #${PANEL_ID} .week-group-members{max-height:150px;overflow:auto;overscroll-behavior:contain;display:grid;gap:2px;margin:6px 0;border:1px solid #e2e8f0;border-radius:5px;background:#fff;scrollbar-gutter:stable}
        #${PANEL_ID} .week-group-members:empty{display:none}
        #${PANEL_ID} .week-group-members label{display:flex;align-items:center;gap:7px;min-width:0;padding:4px 7px;font-size:12px;line-height:20px;cursor:pointer}
        #${PANEL_ID} .week-group-members label:hover{background:#f1f5f9}
        #${PANEL_ID} .week-group-members label:has(input:checked){background:#eff6ff;color:#1d4ed8}
        #${PANEL_ID} .week-group-members label:focus-within{outline:2px solid #93c5fd;outline-offset:-2px}
        #${PANEL_ID} .week-group-members label[data-occupied="true"]{color:#64748b}
        #${PANEL_ID} .week-group-members label span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        #${PANEL_ID} .week-group-members input{flex:none;margin:0;accent-color:#2563eb}
        #${PANEL_ID} .week-group-buttons{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
        #${PANEL_ID} [data-week-group-save]{background:#2563eb;border-color:#2563eb;color:white}
        #${PANEL_ID} [data-week-group-detail]{font-size:11px;font-weight:400;margin-top:5px}
        #${PANEL_ID} .week-detach{font:inherit;font-size:10px;line-height:1.6;padding:0 7px;border:1px solid #bfdbfe;border-radius:99px;background:#eff6ff;color:#1d4ed8;cursor:pointer;white-space:nowrap;vertical-align:baseline;margin-left:4px}
        #${PANEL_ID} .week-detach:hover:not(:disabled){background:#2563eb;border-color:#2563eb;color:#fff}
        #${PANEL_ID} .week-detach:disabled{opacity:.45;cursor:default}
        #${PANEL_ID} [data-week-group-detail] p{white-space:normal;margin:4px 0;line-height:1.5;color:#64748b}
        #${PANEL_ID} .week-table-wrap{flex:1;min-height:160px;overflow:auto;overscroll-behavior:contain;border:1px solid #cbd5e1;border-radius:8px;background:#fff;scrollbar-gutter:stable}
        #${PANEL_ID} .week-table{table-layout:fixed;border-collapse:separate;border-spacing:0;width:100%;min-width:840px;font-size:12px}
        #${PANEL_ID} .week-table th,#${PANEL_ID} .week-table td{padding:6px 4px;border-bottom:1px solid #eef2f7;text-align:left;vertical-align:middle;overflow-wrap:anywhere}
        #${PANEL_ID} .week-table thead th{position:sticky;top:0;z-index:3;background:#fef9c3;color:#3f3a22;font-weight:600;white-space:nowrap;border-bottom:1px solid #fde68a}
        #${PANEL_ID} .week-table thead th button{display:flex;align-items:center;gap:2px;width:100%;font:inherit;font-weight:600;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:left}
        #${PANEL_ID} .week-table thead th button:hover{color:#1d4ed8}
        #${PANEL_ID} .week-table thead th i{font-style:normal;font-size:9px;line-height:1;opacity:.35}
        #${PANEL_ID} .week-table thead th[aria-sort="ascending"] i,#${PANEL_ID} .week-table thead th[aria-sort="descending"] i{opacity:1;color:#1d4ed8}
        #${PANEL_ID} .week-table tbody td:first-child,#${PANEL_ID} .week-table thead th:first-child{position:sticky;left:0;white-space:normal}
        #${PANEL_ID} .week-table tbody td:first-child{z-index:2;background:#fff}
        #${PANEL_ID} .week-table thead th:first-child{z-index:5;background:#fef9c3}
        #${PANEL_ID} .week-table tbody tr:hover td{background:#f8fbff}
        #${PANEL_ID} .week-table tbody tr.week-complete td{color:#94a3b8;background:#f8fafc}
        #${PANEL_ID} .week-table tbody tr.week-carried td:first-child{box-shadow:inset 3px 0 0 #f59e0b}
        #${PANEL_ID} .week-table tfoot th,#${PANEL_ID} .week-table tfoot td{background:#eef2f7;color:#1e293b;font-weight:600;white-space:nowrap;border-top:1px solid #cbd5e1;border-bottom:0}
        #${PANEL_ID} .week-table tfoot th:first-child{position:sticky;left:0;z-index:6;background:#eef2f7}
        #${PANEL_ID} .week-name{display:block;font-weight:600;color:#1e293b;line-height:1.45;font-size:13px}
        #${PANEL_ID} .week-complete .week-name{color:#64748b}
        #${PANEL_ID} .week-percent{display:block;font-variant-numeric:tabular-nums;font-weight:600;color:#1e40af}
        #${PANEL_ID} .week-bar{display:block;height:4px;margin-top:3px;border-radius:99px;background:#dbeafe;overflow:hidden}
        #${PANEL_ID} .week-bar i{display:block;height:100%;background:#2563eb;border-radius:99px}
        #${PANEL_ID} .week-net{font-variant-numeric:tabular-nums;white-space:nowrap}
        #${PANEL_ID} .week-net.is-up{color:#047857;font-weight:600}
        #${PANEL_ID} .week-net.is-down{color:#b91c1c;font-weight:600}
        #${PANEL_ID} .week-badge{display:inline-block;padding:1px 6px;border-radius:99px;background:#eef2ff;color:#3730a3;font-size:10.5px;line-height:1.6;white-space:nowrap}
        #${PANEL_ID} .week-badge[data-week-badge="已完成"]{background:#dcfce7;color:#166534}
        #${PANEL_ID} .week-badge[data-week-badge="上周延续"]{background:#fef3c7;color:#92400e}
        #${PANEL_ID} .week-badge[data-week-badge="部分项目未纳入"]{background:#fee2e2;color:#991b1b}
        #${PANEL_ID} .week-badge[data-week-badge="本周纳入"]{background:#dbeafe;color:#1e40af}
        #${PANEL_ID} .week-no-match{text-align:center;color:#64748b;padding:26px 12px}
        #${PANEL_ID} .week-table input,#${PANEL_ID} .week-table textarea{box-sizing:border-box;width:100%;font:inherit;color:#334155;padding:4px 6px;border:1px solid transparent;border-radius:6px;background:#f8fafc;min-height:26px;margin:0}
        #${PANEL_ID} .week-table textarea{height:26px;resize:vertical;line-height:1.45}
        #${PANEL_ID} .week-table input:hover,#${PANEL_ID} .week-table textarea:hover{border-color:#cbd5e1}
        #${PANEL_ID} .week-table input:focus,#${PANEL_ID} .week-table textarea:focus{outline:none;border-color:#2563eb;background:#fff;box-shadow:0 0 0 3px #dbeafe}
        #${PANEL_ID} .week-table td.is-saved{animation:insta360-week-saved .9s ease-out}
        #${PANEL_ID}.is-weekly .stats-panel-body{grid-template-columns:240px minmax(0,1fr);gap:16px}
        #${PANEL_ID}.is-weekly .stats-result-column{display:flex;flex-direction:column;gap:6px;overflow:hidden;padding-left:16px}
        #${PANEL_ID}.is-weekly [data-week-board]:not([hidden]){display:flex;flex-direction:column;gap:6px;flex:1;min-height:0}
        #${PANEL_ID}.is-weekly .id-tools{display:none}
        #${PANEL_ID}.is-weekly .dashboard-nav{display:none}
        #${PANEL_ID}.is-scope-collapsed .stats-project-column{display:none}
        #${PANEL_ID}.is-scope-collapsed .stats-panel-body{grid-template-columns:minmax(0,1fr)}
        #${PANEL_ID}.is-compact.is-weekly .stats-result-column{overflow:visible}
        #${PANEL_ID}.is-compact.is-weekly [data-week-board]:not([hidden]){min-height:min(560px,65vh)}
        @keyframes insta360-week-saved{0%{box-shadow:inset 0 0 0 2px #22c55e}100%{box-shadow:inset 0 0 0 2px transparent}}
        #${PANEL_ID} [aria-label="历史快照报告"]{height:200px}
        #${PANEL_ID} [data-action="stop"]{width:100%}
        #${PANEL_ID} .stats-result-empty{padding:22px 16px;border:1px dashed #cbd5e1;border-radius:8px;background:#f8fafc;color:#64748b;font-size:13px}
        #${PANEL_ID}.has-statistics .stats-result-empty{display:none}
        #${PANEL_ID} [data-statistics]{border:1px solid #bfdbfe;border-radius:8px;background:#eff6ff;padding:16px;margin:0 0 12px}
        #${PANEL_ID} .stats-heading{font-weight:600;color:#1e40af}
        #${PANEL_ID} [data-stats-note],#${PANEL_ID} .stats-help{font-size:12px;color:#64748b}
        #${PANEL_ID} .stats-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px 10px;margin:16px 0}
        #${PANEL_ID} .stats-grid span{display:block;font-size:12px;color:#475569}
        #${PANEL_ID} .stats-grid b{display:block;margin-top:3px;font:600 20px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace;color:#1e3a8a;overflow-wrap:anywhere}
        #${PANEL_ID} progress{display:block;appearance:none;width:100%;height:6px;border:0;border-radius:6px;background:#dbeafe;margin:10px 0}
        #${PANEL_ID} progress::-webkit-progress-bar{background:#dbeafe;border-radius:6px}
        #${PANEL_ID} progress::-webkit-progress-value{background:#2563eb;border-radius:6px}
        #${PANEL_ID} .is-partial .stats-heading{color:#b45309}
        #${PANEL_ID} [data-action="copy-report"]{width:100%;background:white;color:#1d4ed8;border-color:#bfdbfe;margin:3px 0 8px}
        #${PANEL_ID} .stats-subtitle{color:#64748b;font-size:13px;margin-bottom:0}
        #${PANEL_ID} .id-tools{margin-top:16px;color:#64748b;font-size:12px}
        #${PANEL_ID} .id-tools .id-buttons{margin-top:8px}
        #${PANEL_ID}.is-compact{padding:14px}
        #${PANEL_ID}.is-compact .stats-panel-body{display:flex;flex-direction:column;overflow:auto;gap:16px}
        #${PANEL_ID}.is-compact .stats-project-column{min-height:0;height:auto;flex-shrink:0}
        #${PANEL_ID}.is-compact [data-project-list]{flex:0 0 170px;min-height:170px}
        #${PANEL_ID}.is-compact .stats-result-column{min-height:auto;overflow:visible;padding:0;border:0;flex-shrink:0}
        #${PANEL_ID}.is-compact .stats-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
        #${PANEL_ID}.is-compact .stats-grid b{font-size:20px}
        #${PANEL_ID}.is-compact .stats-panel-footer .stats-size-help{display:none}
        @media(max-width:480px){#${PANEL_ID} .stats-grid{grid-template-columns:repeat(2,minmax(0,1fr))!important}#${PANEL_ID} .stats-subtitle{font-size:12px}#${PANEL_ID} strong{font-size:16px}#${PANEL_ID} .stats-window-actions{gap:4px}}
        #${PANEL_ID} [data-status]{color:#475569;font-size:12px;margin:0;min-width:0;overflow-wrap:anywhere}
        #${PANEL_ID} summary{cursor:pointer;color:#475569} #${PANEL_ID} textarea{box-sizing:border-box;width:100%;height:76px;margin-top:6px;resize:vertical;font:12px/1.5 monospace}
      </style>
      <div class="stats-panel-header"><div><strong>项目统计数据</strong><p class="stats-subtitle">项目进度、周报看板、历史通过率与全部评论</p></div><div class="stats-window-actions"><button type="button" data-action="maximize" aria-pressed="false">最大化</button><button type="button" data-action="close" aria-label="关闭项目统计面板" title="关闭（Esc），保留选择和结果">×</button></div></div>
      <div class="stats-panel-body"><div class="stats-project-column"><p data-count></p>
      <div class="id-tabs" role="tablist" aria-label="项目清单范围">
        <button type="button" role="tab" data-action="tab-page">本页项目</button>
        <button type="button" role="tab" data-action="tab-saved">累计项目</button>
      </div>
      <input type="search" data-project-search aria-label="搜索项目名称或 ID" placeholder="搜索项目名称或 ID">
      <p data-search-note></p>
      <div class="id-selection-tools"><span>搜索结果</span><button type="button" data-action="select">全选</button><button type="button" data-action="none">全不选</button><button type="button" data-action="purge" hidden>删除已剔除</button><button type="button" class="id-clear-inline" data-action="clear" hidden>清空累计</button></div>
      <div data-project-list role="group" aria-label="可选择的项目"></div>
      <p data-no-match hidden>没有匹配的项目，清空搜索可查看全部。</p>
      <div class="collection-actions"><button type="button" data-action="add" title="只累计本页勾选的项目">累计本页</button><button type="button" data-action="copy-selected">复制所选 ID</button></div>
      <details class="manual-input"><summary>粘贴项目 ID / 链接</summary><textarea data-project-input aria-label="输入项目 ID 或项目链接" placeholder="10,20 或 idlist = [10, 20]"></textarea><button type="button" data-action="import">加入累计清单</button></details>
      </div><div class="stats-result-column">
      <div class="dashboard-nav"><div class="dashboard-exports"><button type="button" data-action="stop-all" hidden>停止当前读取</button><button type="button" data-action="export-all" disabled>导出已读数据 Excel</button></div><div class="tool-tabs" role="tablist" aria-label="统计功能"><button type="button" role="tab" data-action="view-overview">项目进度</button><button type="button" role="tab" data-action="view-history">历史通过率</button><button type="button" role="tab" data-action="view-comments">全部评论</button><button type="button" role="tab" data-action="view-weekly">周报看板</button></div></div>
      <div data-overview>
      <div class="stats-actions"><button type="button" data-action="stats">统计所选项目</button><button type="button" data-action="stop" hidden style="display:none">停止统计</button></div>
      <div class="weekly-tools"><label>报告日期<input type="date" data-weekly-date aria-label="本期报告日期"></label><button type="button" data-action="save-snapshot" disabled>保存本期快照</button></div>
      <p class="stats-subtitle" data-weekly-comparison></p>
      <div class="stats-result-empty">选好项目后点击「统计所选项目」，查看已标注、已审核及两类进度。保存本期快照，下周对比同一组项目。</div>
      <div data-statistics hidden></div>
      <details class="weekly-history"><summary>历史快照（当前这组项目）</summary><select data-history-select aria-label="查看历史快照日期"></select><textarea readonly hidden aria-label="历史快照报告"></textarea><p>快照仅保存在此浏览器的油猴存储中。报告日期不改变实际采集时间；快照差值表示净变化。</p></details>
      </div>
      <div data-review-tools hidden></div><div data-week-board hidden></div>
      <details class="id-tools"><summary>复制格式 / 累计管理</summary>
      <div class="id-buttons">
        <button type="button" data-action="page">复制本页 ID</button>
        <button type="button" data-action="all">复制累计 ID</button>
        <button type="button" data-action="clear" title="开始新一组，清空累计项目及剔除记录">清空累计</button>
      </div>
      <details data-id-detail><summary>查看 / 手动复制 ID</summary><textarea readonly aria-label="项目 ID 复制结果"></textarea></details></details>
      </div></div>
      <div class="stats-panel-footer"><p data-status role="status">勾选需要的项目，再点「统计所选项目」。</p><span><span class="stats-size-help">拖动右下角调整大小 · </span><button type="button" data-action="reset-size">恢复默认大小</button></span></div>
      <button type="button" data-panel-resize aria-label="调整面板大小" title="拖动调整大小；方向键每次调整 40 像素"></button>`;
    const mountedPanel = panel;
    reviewTools = mountReviewTools(panel.querySelector('[data-review-tools]'), {
      onClose: () => { if (panel === mountedPanel) setPanelOpen(false, true); },
      onStatus: message => { if (panel === mountedPanel) notify(message); },
      onBusy: () => { if (panel === mountedPanel) updateDashboardActions(); },
      onChange: () => { if (panel === mountedPanel) updateDashboardActions(); },
    });
    weeklyBoard?.dispose();
    weeklyBoard = mountWeeklyBoard(panel.querySelector('[data-week-board]'), {
      readStorage, writeStorage:(key,value)=>{if(typeof GM_setValue==='function')GM_setValue(key,value);else sessionStorage.setItem(key,JSON.stringify(value));},
      snapshots:loadSnapshots, readProject:projectData,
      onStatus:message=>{if(panel===mountedPanel)notify(message);},
      onBusy:()=>{if(panel===mountedPanel)updateDashboardActions();},
      onChange:()=>{if(panel===mountedPanel)updateDashboardActions();},
    });
    setToolView(toolView);
    panel.classList.toggle('is-scope-collapsed', scopeCollapsed);
    const scopeButton = panel.querySelector('[data-action="weekly-scope"]');
    if (scopeButton) {
      scopeButton.textContent = scopeCollapsed ? '展开项目栏' : '收起项目栏';
      scopeButton.setAttribute('aria-pressed', String(scopeCollapsed));
    }
    panel.querySelector('[data-weekly-date]').value = weeklyDate;
    panel.querySelector('[data-project-search]').value = projectSearch;
    panel.querySelector('[data-project-search]').addEventListener('input', event => { projectSearch = event.target.value; render(); });
    for (const type of ['keydown', 'keyup', 'keypress']) panel.addEventListener(type, event => {
      event.stopPropagation();
      if (type === 'keydown' && event.key === 'Escape') { setPanelOpen(false, true); event.preventDefault(); }
      if (type === 'keydown' && ['ArrowLeft', 'ArrowRight'].includes(event.key) && event.target.closest('.tool-tabs')) {
        const modes = ['overview', 'history', 'comments', 'weekly'];
        const next = modes[(modes.indexOf(toolView) + (event.key === 'ArrowRight' ? 1 : modes.length-1)) % modes.length];
        setToolView(next); panel.querySelector(`[data-action="view-${next}"]`).focus(); event.preventDefault();
      }
    });
    panel.querySelector('[data-panel-resize]').addEventListener('pointerdown', event => {
      if (event.button !== 0 || panelMaximized) return;
      const bounds = panel.getBoundingClientRect();
      panelDrag = {pointerId: event.pointerId, x: event.clientX, y: event.clientY,
        width: bounds.width, height: bounds.height, left: bounds.left};
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_) { /* 合成事件没有活动指针。 */ }
      panel.classList.add('is-resizing');
      event.preventDefault();
    });
    panel.querySelector('[data-panel-resize]').addEventListener('keydown', event => {
      const directions = {ArrowRight: [40, 0], ArrowLeft: [-40, 0], ArrowDown: [0, 40], ArrowUp: [0, -40]};
      const delta = directions[event.key];
      if (!delta) return;
      const bounds = panel.getBoundingClientRect();
      resizePanel(bounds.width + delta[0], bounds.height + delta[1], bounds.left);
      event.preventDefault();
    });
    panel.addEventListener('change', event => {
      if (event.target.matches('[data-weekly-date]')) {
        const date = event.target.value;
        if (validDate(date)) { weeklyDate = date; if (statistics) statistics.date = date; renderStatistics(); }
        else { event.target.value = weeklyDate; notify('请选择有效的报告日期。'); }
        return;
      }
      if (event.target.matches('[data-history-select]')) { updateHistoryPreview(); return; }
      const checkbox = event.target.closest('input[data-select-id]');
      if (!checkbox) return;
      clearStatistics();
      try {
        setSelected(checkbox.dataset.selectId, checkbox.checked);
        notify(checkbox.checked ? '已恢复，请点击「统计所选项目」更新结果。' : '已剔除，请点击「统计所选项目」更新结果。');
      } catch (_) { notify('选择仅在当前页面保留，保存失败；请先复制所需 ID。'); }
      render();
    });
    panel.addEventListener('click', async event => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      if (button.dataset.action === 'close') { setPanelOpen(false, true); return; }
      if (button.dataset.action === 'maximize') { panelMaximized = !panelMaximized; positionPanel(); return; }
      if (button.dataset.action === 'reset-size') { panelSize = null; panelMaximized = false; saveUiPrefs(); positionPanel(); return; }
      if (button.dataset.action.startsWith('view-')) { setToolView(button.dataset.action.slice(5)); return; }
      if (button.dataset.action === 'export-all') { exportAll(); return; }
      if (button.dataset.action === 'weekly-read') { await weeklyBoard?.read(); return; }
      if (button.dataset.action === 'weekly-copy') { await weeklyBoard?.copy(); return; }
      if (button.dataset.action === 'weekly-export') { weeklyBoard?.export(); return; }
      if (button.dataset.action === 'weekly-delete') { weeklyBoard?.deleteWeek(); return; }
      if (button.dataset.action === 'weekly-backup') { weeklyBoard?.backup(); return; }
      if (button.dataset.action === 'weekly-restore') { panel.querySelector('[data-week-restore]').click(); return; }
      if (button.dataset.action === 'weekly-scope') {
        scopeCollapsed = !scopeCollapsed;
        panel.classList.toggle('is-scope-collapsed', scopeCollapsed);
        button.textContent = scopeCollapsed ? '展开项目栏' : '收起项目栏';
        button.setAttribute('aria-pressed', String(scopeCollapsed));
        saveUiPrefs();
        return;
      }
      if (button.dataset.action === 'stop-all') {
        if (statistics?.running) { statistics.reason = '已停止'; statistics.controller.abort(); }
        reviewTools?.cancel(); weeklyBoard?.cancel(); return;
      }
      try {
        syncProjects();
        if (statistics && statisticsKey !== selectionKey()) {
          clearStatistics();
          render();
          notify('所选范围已改变，请重新点击「统计所选项目」。');
        }
        if (button.dataset.action === 'stats') { await startStatistics(); return; }
        if (button.dataset.action === 'stop') {
          if (statistics && statistics.running) { statistics.reason = '已停止'; statistics.controller.abort(); }
          return;
        }
        if (button.dataset.action === 'copy-report') { await copyReport(); return; }
        if (button.dataset.action === 'save-snapshot') { saveWeeklySnapshot(); return; }
        switch (button.dataset.action) {
          case 'copy-selected': await copy(selected(activeProjects()).map(project => project.id), '所选'); break;
          case 'import': {
            const input = panel.querySelector('[data-project-input]');
            const ids = parseInput(input.value);
            const known = new Map(pageProjects.map(project => [project.id, project]));
            state.projects = projectsOf([...state.projects, ...ids.map(id => known.get(id) || {id, name: ''})]);
            state.excluded = state.excluded.filter(id => !ids.includes(id));
            saveState(); view = 'saved'; projectSearch = ''; panel.querySelector('[data-project-search]').value = '';
            notify(`已加入 ${ids.length} 个去重项目，当前使用累计清单。`); input.value = ''; break;
          }
          case 'tab-page': view = 'page'; break;
          case 'tab-saved': view = 'saved'; break;
          case 'exclude': {
            clearStatistics();
            const id = button.dataset.project;
            const keep = state.excluded.includes(id);
            setSelected(id, keep);
            notify(keep ? '已恢复，请点击「统计所选项目」更新结果。' : '已剔除，请点击「统计所选项目」更新结果。');
            break;
          }
          case 'select':
          case 'none': {
            clearStatistics();
            const currentIds = new Set(activeProjects().filter(matchesSearch).map(project => project.id));
            state.excluded = state.excluded.filter(id => !currentIds.has(id));
            if (button.dataset.action === 'none') state.excluded = validIds([...state.excluded, ...currentIds]);
            saveState();
            notify(button.dataset.action === 'none' ? '当前清单已全部剔除，可勾选或点「恢复」。' : '当前清单已全部勾选。');
            break;
          }
          case 'page':
            view = 'page';
            render();
            await copy(selected(pageProjects).map(project => project.id), '本页');
            break;
          case 'add': {
            const kept = selected(pageProjects);
            if (!kept.length) { notify('没有勾选项目，请先勾选本页需要累计的项目。'); break; }
            const before = state.projects.length;
            state.projects = projectsOf([...state.projects, ...kept]);
            const readded = new Set(kept.map(project => project.id));
            state.excluded = state.excluded.filter(id => !readded.has(id));
            saveState();
            notify(`新增 ${state.projects.length - before} 个，累计保留 ${selected(state.projects).length} 个；剔除项不会重新加入。`);
            break;
          }
          case 'all':
            view = 'saved';
            render();
            await copy(selected(state.projects).map(project => project.id), '累计');
            break;
          case 'remove': {
            clearStatistics();
            const id = button.dataset.project;
            const dropped = state.projects.find(project => project.id === id);
            state.projects = state.projects.filter(project => project.id !== id);
            state.excluded = validIds([...state.excluded, id]);
            saveState();
            notify(`已删除「${dropped ? displayName(dropped) : id}」；需要时可回「本页项目」重新累计或粘贴 ID 加回。`);
            break;
          }
          case 'purge': {
            clearStatistics();
            const dropped = new Set(state.excluded);
            const targets = state.projects.filter(project => dropped.has(project.id));
            if (!targets.length) { notify('没有已剔除的项目可以删除。'); break; }
            if (!window.confirm(`删除 ${targets.length} 个已剔除的项目？删除后需要时可重新累计或粘贴 ID 加回。`)) break;
            state.projects = state.projects.filter(project => !dropped.has(project.id));
            saveState();
            notify(`已删除 ${targets.length} 个已剔除项目，累计保留 ${state.projects.length} 个。`);
            break;
          }
          case 'clear':
            clearStatistics();
            if (state.projects.length && !window.confirm(`清空 ${state.projects.length} 个累计项目和剔除记录？`)) break;
            state.projects = [];
            state.excluded = [];
            saveState();
            view = 'page';
            notify('已清空累计和剔除记录，可以开始选择下一组项目。');
            break;
        }
      } catch (error) { notify(error.message || '操作未完成，请重试；选择和累计保存失败时可先复制 ID。'); }
      render();
    });
    document.body.appendChild(panel);
  }

  function refresh() {
    const isProjectRoute = /\/workspaces\/[^/]+\/projects(?:\/|$)/.test(location.pathname);
    if (!isProjectRoute) {
      clearStatistics();
      weeklyBoard?.setScope({workspace:'',selected:[],excluded:[],context:'outside'});
      reviewTools?.setProjects([], 'outside');
      panelOpen = false;
      previousScope = '';
      applyPanelVisibility();
      if (launcher) launcher.remove();
      return;
    }
    if (!panel || !panel.isConnected) createPanel();
    mountLauncher();
    applyPanelVisibility();
    const scope = location.pathname + location.search;
    if (scope !== previousScope) {
      clearStatistics();
      reviewTools?.setProjects([], scope);
      previousScope = scope;
      panel.querySelector('[aria-label="项目 ID 复制结果"]').value = '';
      view = 'page';
      notify('左侧勾选项目，再选择项目进度、历史通过率或全部评论。跨页可累计项目。');
    }
    try { syncProjects(); }
    catch (_) { notify('项目已读取，名称或选择暂未保存；请先复制需要的 ID。'); }
    render();
  }

  const observer = new MutationObserver(records => {
    if (records.every(record => panel && panel.contains(record.target)
      || launcher && launcher.contains(record.target))) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 150);
  });
  observer.observe(document.body, {subtree: true, childList: true,
    attributes: true, attributeFilter: ['style', 'class', 'hidden', 'href', 'data-project-id']});
  window.addEventListener('popstate', refresh);
  window.addEventListener('resize', positionPanel);
  window.addEventListener('scroll', positionPanel, {passive: true});
  document.addEventListener('pointermove', event => {
    if (!panelDrag || event.pointerId !== panelDrag.pointerId) return;
    resizePanel(panelDrag.width + event.clientX - panelDrag.x,
      panelDrag.height + event.clientY - panelDrag.y, panelDrag.left);
  });
  const stopResize = event => {
    if (!panelDrag || event.pointerId !== panelDrag.pointerId) return;
    panelDrag = null;
    if (panel) panel.classList.remove('is-resizing');
  };
  document.addEventListener('pointerup', stopResize);
  document.addEventListener('pointercancel', stopResize);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panelOpen) {
      setPanelOpen(false, true);
      event.preventDefault();
    }
  });
  window.setInterval(refresh, 1000);
  refresh();
})();

})();
