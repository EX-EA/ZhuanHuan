/**
 * 前端逻辑
 */

const CONFIG = {
  MAX_RECORDS: 10,
  STORAGE_KEY: 'conv_records'
};

const elements = {
  statusBadge: document.getElementById('status-badge'),
  statusText: document.getElementById('status-text'),
  testApiKey: document.getElementById('test-api-key'),
  testModel: document.getElementById('test-model'),
  testMessage: document.getElementById('test-message'),
  testStream: document.getElementById('test-stream'),
  testBtn: document.getElementById('test-btn'),
  clearBtn: document.getElementById('clear-btn'),
  testResult: document.getElementById('test-result'),
  recordsBody: document.getElementById('records-body'),
  clearRecordsBtn: document.getElementById('clear-records-btn')
};

document.addEventListener('DOMContentLoaded', () => {
  init();
});

function init() {
  checkStatus();
  loadRecords();
  elements.testBtn.addEventListener('click', runTest);
  elements.clearBtn.addEventListener('click', clearResult);
  elements.clearRecordsBtn.addEventListener('click', clearRecords);
}

async function checkStatus() {
  try {
    const response = await fetch('/v1/models');
    if (response.ok) {
      elements.statusBadge.className = 'status-badge online';
      elements.statusText.textContent = '正常';
    } else {
      throw new Error('error');
    }
  } catch (error) {
    elements.statusBadge.className = 'status-badge offline';
    elements.statusText.textContent = '异常';
  }
}

async function runTest() {
  const apiKey = elements.testApiKey.value.trim();
  const model = elements.testModel.value.trim();
  const message = elements.testMessage.value.trim();
  const useStream = elements.testStream.checked;

  if (!apiKey || !model || !message) {
    showResult('请填写完整信息', 'error');
    return;
  }

  elements.testBtn.disabled = true;
  elements.testBtn.textContent = '发送中...';
  
  const startTime = performance.now();
  let record = {
    time: new Date().toLocaleTimeString(),
    apiUrl: '',
    model: '',
    inputTokens: '-',
    outputTokens: '-',
    totalTokens: '-',
    duration: 0,
    status: 'error',
    isStream: useStream
  };

  try {
    const { apiUrl, realModel } = parseModelName(model);
    record.apiUrl = apiUrl || '-';
    record.model = realModel || model;

    const response = await fetch('/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: model,
        messages: [{ role: 'user', content: message }],
        max_tokens: 100,
        stream: useStream
      })
    });

    const duration = ((performance.now() - startTime) / 1000).toFixed(2);
    record.duration = duration;

    if (!response.ok) {
      const errorText = await response.text();
      showResult(`错误 ${response.status}`, 'error');
      addRecord(record);
      return;
    }

    if (useStream && response.headers.get('content-type')?.includes('text/event-stream')) {
      await handleStreamResponse(response, record, duration);
    } else {
      const data = await response.json();
      const content = data.choices?.[0]?.message?.content || JSON.stringify(data, null, 2);
      
      if (data.usage) {
        record.inputTokens = data.usage.prompt_tokens || '-';
        record.outputTokens = data.usage.completion_tokens || '-';
        record.totalTokens = data.usage.total_tokens || '-';
      }
      
      record.status = 'success';
      showResult(content, 'success', duration, record.totalTokens);
      addRecord(record);
    }

  } catch (error) {
    const duration = ((performance.now() - startTime) / 1000).toFixed(2);
    record.duration = duration;
    showResult('请求失败', 'error');
    addRecord(record);
  } finally {
    elements.testBtn.disabled = false;
    elements.testBtn.textContent = '发送';
  }
}

async function handleStreamResponse(response, record, duration) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let fullContent = '';
  let buffer = '';

  showResult('', 'streaming');
  const resultContent = elements.testResult.querySelector('.result-content') || elements.testResult;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data: ')) continue;

        const data = trimmed.slice(6);
        if (data === '[DONE]') continue;

        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta;
          if (delta?.content) {
            fullContent += delta.content;
            resultContent.textContent = fullContent;
            elements.testResult.scrollTop = elements.testResult.scrollHeight;
          }
          if (parsed.usage) {
            record.inputTokens = parsed.usage.prompt_tokens || '-';
            record.outputTokens = parsed.usage.completion_tokens || '-';
            record.totalTokens = parsed.usage.total_tokens || '-';
          }
        } catch (e) {}
      }
    }

    record.status = 'success';
    addRecord(record);
    
    const meta = document.createElement('div');
    meta.className = 'result-meta';
    meta.textContent = `${duration}s | 流式`;
    elements.testResult.appendChild(meta);

  } catch (error) {
    record.status = 'error';
    addRecord(record);
  }
}

function showResult(content, type, duration, tokens) {
  let html = '';
  
  if (type === 'error') {
    html = `<div class="result-content" style="color: var(--error)">${escapeHtml(content)}</div>`;
  } else if (type === 'streaming') {
    html = `<div class="result-content"></div>`;
  } else {
    html = `<div class="result-content">${escapeHtml(content)}</div>`;
    if (duration) {
      html += `<div class="result-meta">${duration}s | ${tokens || '-'} token</div>`;
    }
  }
  
  elements.testResult.innerHTML = html;
}

function clearResult() {
  elements.testResult.innerHTML = '<div class="result-placeholder">点击发送查看结果</div>';
  elements.testApiKey.value = '';
  elements.testMessage.value = '你好';
}

function parseModelName(encodedModel) {
  if (!encodedModel) return { apiUrl: '', realModel: '' };
  
  const separatorIndex = encodedModel.indexOf('###');
  if (separatorIndex === -1) {
    return { apiUrl: '', realModel: encodedModel.replace(/#/g, '') };
  }
  
  const apiUrl = encodedModel.substring(0, separatorIndex).trim();
  const encodedModelName = encodedModel.substring(separatorIndex + 3);
  const realModel = encodedModelName.replace(/#/g, '').trim();
  
  return { apiUrl, realModel };
}

function loadRecords() {
  const records = JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEY) || '[]');
  renderRecords(records);
}

function addRecord(record) {
  const records = JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEY) || '[]');
  records.unshift(record);
  
  if (records.length > CONFIG.MAX_RECORDS) {
    records.pop();
  }
  
  localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(records));
  renderRecords(records);
}

function renderRecords(records) {
  if (records.length === 0) {
    elements.recordsBody.innerHTML = '<tr class="empty-row"><td colspan="6">暂无</td></tr>';
    return;
  }
  
  elements.recordsBody.innerHTML = records.map(record => `
    <tr>
      <td>${record.time}</td>
      <td class="api-url" title="${record.apiUrl}">${record.apiUrl}</td>
      <td>${record.model}</td>
      <td class="token-info">
        ${record.totalTokens !== '-' ? record.totalTokens : '-'}
      </td>
      <td>${record.duration}s</td>
      <td class="${record.status === 'success' ? 'status-success' : 'status-error'}">
        ${record.status === 'success' ? '✓' : '✗'}
      </td>
    </tr>
  `).join('');
}

function clearRecords() {
  if (confirm('清空所有记录？')) {
    localStorage.removeItem(CONFIG.STORAGE_KEY);
    renderRecords([]);
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
