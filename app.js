// ===== VoiceType — Core Application =====

const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
const OPENAI_API_URL = 'https://api.openai.com/v1/audio/transcriptions';
const MAX_RECORDING_SECONDS = 300; // 5 minutes

const TRANSCRIPTION_PROMPT = `You are a transcription assistant. Transcribe the following audio exactly as spoken.

Rules:
- Add proper punctuation: periods, commas, question marks, exclamation marks, em-dashes (—), semicolons
- Capitalize the first word of each sentence and proper nouns
- Use hyphens for compound words where appropriate (e.g., well-known, self-driving)
- Separate distinct thoughts or topic changes into new paragraphs
- Do NOT add, remove, or rephrase any words — transcribe verbatim
- Do NOT add any commentary, headers, labels, or markdown formatting
- Output ONLY the transcribed text, nothing else`;

// ===== State =====
let currentState = 'idle';
let mediaRecorder = null;
let audioChunks = [];
let timerInterval = null;
let elapsedSeconds = 0;
let audioStream = null;
let lastAudioBlob = null;
let lastAudioMimeType = null;

// Audio visualization
let audioContext = null;
let analyserNode = null;
let animationFrameId = null;

// PWA install
let deferredInstallPrompt = null;

// ===== DOM Elements =====
const $ = (id) => document.getElementById(id);

const states = {
    idle: $('idleState'),
    recording: $('recordingState'),
    processing: $('processingState'),
    result: $('resultState'),
    error: $('errorState'),
};

const els = {
    recordBtn: $('recordBtn'),
    stopBtn: $('stopBtn'),
    copyBtn: $('copyBtn'),
    shareBtn: $('shareBtn'),
    newRecordingBtn: $('newRecordingBtn'),
    retryBtn: $('retryBtn'),
    errorNewBtn: $('errorNewBtn'),
    settingsBtn: $('settingsBtn'),
    closeSettingsBtn: $('closeSettingsBtn'),
    saveSettingsBtn: $('saveSettingsBtn'),
    toggleKeyVisibility: $('toggleKeyVisibility'),
    settingsOverlay: $('settingsOverlay'),
    apiKeyInput: $('apiKeyInput'),
    timer: $('timer'),
    resultText: $('resultText'),
    errorMessage: $('errorMessage'),
    toast: $('toast'),
    // Provider elements
    providerGemini: $('providerGemini'),
    providerOpenai: $('providerOpenai'),
    geminiKeyGroup: $('geminiKeyGroup'),
    openaiKeyGroup: $('openaiKeyGroup'),
    openaiKeyInput: $('openaiKeyInput'),
    toggleOpenaiKeyVisibility: $('toggleOpenaiKeyVisibility'),
    // History elements
    historyBtn: $('historyBtn'),
    historyOverlay: $('historyOverlay'),
    closeHistoryBtn: $('closeHistoryBtn'),
    clearHistoryBtn: $('clearHistoryBtn'),
    historyList: $('historyList'),
    // Install elements
    installBanner: $('installBanner'),
    installBtn: $('installBtn'),
    dismissInstallBtn: $('dismissInstallBtn'),
    // UX elements
    providerBadge: $('providerBadge'),
    wordCount: $('wordCount'),
};

// ===== State Machine =====
function setState(newState) {
    if (states[currentState]) states[currentState].classList.remove('active');
    currentState = newState;
    if (states[currentState]) states[currentState].classList.add('active');
}

// ===== Haptic Feedback =====
function haptic(style = 'light') {
    if (!navigator.vibrate) return;
    if (style === 'light') navigator.vibrate(10);
    else if (style === 'medium') navigator.vibrate(25);
    else if (style === 'heavy') navigator.vibrate([30, 10, 30]);
}

// ===== Provider Badge =====
function updateProviderBadge() {
    const provider = getProvider();
    els.providerBadge.textContent = provider === 'openai' ? 'Using OpenAI Whisper' : 'Using Gemini';
}

// ===== Toast =====
let toastTimeout = null;
function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => els.toast.classList.remove('show'), 2200);
}

// ===== Provider =====
function getProvider() {
    return localStorage.getItem('voicetype_provider') || 'gemini';
}

function setProvider(provider) {
    localStorage.setItem('voicetype_provider', provider);
}

// ===== Settings =====
function getApiKey() {
    return localStorage.getItem('voicetype_api_key') || '';
}

function saveApiKey(key) {
    localStorage.setItem('voicetype_api_key', key.trim());
}

function getOpenaiKey() {
    return localStorage.getItem('voicetype_openai_key') || '';
}

function saveOpenaiKey(key) {
    localStorage.setItem('voicetype_openai_key', key.trim());
}

function getActiveApiKey() {
    return getProvider() === 'openai' ? getOpenaiKey() : getApiKey();
}

function openSettings() {
    els.apiKeyInput.value = getApiKey();
    els.openaiKeyInput.value = getOpenaiKey();
    updateProviderUI(getProvider());
    els.settingsOverlay.classList.add('active');
}

function closeSettings() {
    els.settingsOverlay.classList.remove('active');
}

function updateProviderUI(provider) {
    if (provider === 'openai') {
        els.providerOpenai.classList.add('active');
        els.providerGemini.classList.remove('active');
        els.geminiKeyGroup.style.display = 'none';
        els.openaiKeyGroup.style.display = 'block';
    } else {
        els.providerGemini.classList.add('active');
        els.providerOpenai.classList.remove('active');
        els.geminiKeyGroup.style.display = 'block';
        els.openaiKeyGroup.style.display = 'none';
    }
}

// ===== History =====
const HISTORY_KEY = 'voicetype_history';
const MAX_HISTORY = 50;

function getHistory() {
    try {
        return JSON.parse(localStorage.getItem(HISTORY_KEY)) || [];
    } catch { return []; }
}

function addToHistory(text, duration) {
    const history = getHistory();
    history.unshift({ id: Date.now(), text, timestamp: Date.now(), duration });
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}

function deleteHistoryItem(id) {
    const history = getHistory().filter(h => h.id !== id);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}

function clearHistory() {
    localStorage.removeItem(HISTORY_KEY);
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function renderHistory() {
    const history = getHistory();
    els.historyList.innerHTML = '';

    if (history.length === 0) {
        els.historyList.innerHTML = '<p class="history-empty">No transcriptions yet</p>';
        return;
    }

    history.forEach(item => {
        const el = document.createElement('div');
        el.className = 'history-item';
        const date = new Date(item.timestamp);
        const timeStr = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
            + ' ' + date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        const durStr = item.duration ? `${item.duration}s` : '';
        const preview = item.text.length > 120 ? item.text.slice(0, 120) + '...' : item.text;
        el.innerHTML = `
            <div class="history-item-header">
                <div class="history-meta">${timeStr}${durStr ? ' · ' + durStr : ''}</div>
                <button class="history-delete" aria-label="Delete">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>
            </div>
            <div class="history-preview">${escapeHtml(preview)}</div>
        `;
        // Tap body to copy
        el.querySelector('.history-preview').addEventListener('click', () => {
            navigator.clipboard.writeText(item.text).then(() => showToast('Copied to clipboard'));
        });
        // Delete button
        el.querySelector('.history-delete').addEventListener('click', (e) => {
            e.stopPropagation();
            deleteHistoryItem(item.id);
            renderHistory();
            haptic('light');
        });
        els.historyList.appendChild(el);
    });
}

function openHistory() {
    renderHistory();
    els.historyOverlay.classList.add('active');
}

function closeHistory() {
    els.historyOverlay.classList.remove('active');
}

// ===== Timer =====
function startTimer() {
    elapsedSeconds = 0;
    updateTimerDisplay();
    timerInterval = setInterval(() => {
        elapsedSeconds++;
        updateTimerDisplay();
        if (elapsedSeconds >= MAX_RECORDING_SECONDS) {
            stopRecording();
        }
    }, 1000);
}

function stopTimer() {
    clearInterval(timerInterval);
    timerInterval = null;
}

function updateTimerDisplay() {
    const min = Math.floor(elapsedSeconds / 60);
    const sec = elapsedSeconds % 60;
    els.timer.textContent = `${min}:${sec.toString().padStart(2, '0')}`;
}

// ===== Audio Visualization =====
function startVisualization() {
    const bars = document.querySelectorAll('.wave-bar');
    const dataArray = new Uint8Array(analyserNode.frequencyBinCount);
    const barCount = bars.length;

    function draw() {
        animationFrameId = requestAnimationFrame(draw);
        analyserNode.getByteFrequencyData(dataArray);

        for (let i = 0; i < barCount; i++) {
            const index = Math.floor((i / barCount) * dataArray.length * 0.6);
            const value = dataArray[index];
            const height = Math.max(4, (value / 255) * 48);
            bars[i].style.height = height + 'px';
            bars[i].style.opacity = 0.4 + (value / 255) * 0.6;
        }
    }
    draw();
}

function stopVisualization() {
    if (animationFrameId) {
        cancelAnimationFrame(animationFrameId);
        animationFrameId = null;
    }
    if (audioContext) {
        audioContext.close().catch(() => {});
        audioContext = null;
        analyserNode = null;
    }
    // Reset bars
    document.querySelectorAll('.wave-bar').forEach(bar => {
        bar.style.height = '4px';
        bar.style.opacity = '0.5';
    });
}

// ===== Recording =====
async function startRecording() {
    const key = getActiveApiKey();
    if (!key) {
        openSettings();
        showToast(`Please add your ${getProvider() === 'openai' ? 'OpenAI' : 'Gemini'} API key first`);
        return;
    }

    try {
        audioStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: true,
                sampleRate: 16000,
            }
        });
    } catch (err) {
        showError(getMicErrorMessage(err));
        return;
    }

    // Set up audio visualization
    try {
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const source = audioContext.createMediaStreamSource(audioStream);
        analyserNode = audioContext.createAnalyser();
        analyserNode.fftSize = 256;
        source.connect(analyserNode);
        startVisualization();
    } catch (e) {
        // Visualization is non-critical, continue without it
    }

    audioChunks = [];

    // Determine supported MIME type
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : 'audio/mp4';

    mediaRecorder = new MediaRecorder(audioStream, { mimeType });

    mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
        const audioBlob = new Blob(audioChunks, { type: mimeType });
        lastAudioBlob = audioBlob;
        lastAudioMimeType = mimeType;
        processAudio(audioBlob, mimeType);
    };

    mediaRecorder.start(1000); // Capture in 1-second chunks
    setState('recording');
    startTimer();
}

function stopRecording() {
    stopTimer();
    stopVisualization();
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
    }
    if (audioStream) {
        audioStream.getTracks().forEach(track => track.stop());
        audioStream = null;
    }
    setState('processing');
}

function getMicErrorMessage(err) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        return 'Microphone access was denied. Please allow microphone permission in your browser settings and try again.';
    }
    if (err.name === 'NotFoundError') {
        return 'No microphone found. Please connect a microphone and try again.';
    }
    return `Could not access microphone: ${err.message}`;
}

// ===== Gemini API =====
async function processWithGemini(audioBlob, mimeType) {
    const apiKey = getApiKey();
    const base64Audio = await blobToBase64(audioBlob);
    const apiMimeType = mimeType.split(';')[0];

    const requestBody = {
        contents: [{
            parts: [
                { text: TRANSCRIPTION_PROMPT },
                {
                    inline_data: {
                        mime_type: apiMimeType,
                        data: base64Audio,
                    }
                }
            ]
        }],
        generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 8192,
        }
    };

    const response = await fetch(`${GEMINI_API_URL}?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const msg = errorData?.error?.message || `API request failed (${response.status})`;

        if (response.status === 400 && msg.includes('API key')) {
            throw new Error('Invalid API key. Please check your Gemini key in Settings.');
        }
        if (response.status === 429) {
            throw new Error('Rate limit reached. Please wait a moment and try again.');
        }
        if (response.status === 403) {
            throw new Error('API key does not have access. Please check your Gemini key in Settings.');
        }
        throw new Error(msg);
    }

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

    if (!text) {
        throw new Error('No speech was detected. Please try again and speak clearly into the microphone.');
    }

    return text;
}

// ===== OpenAI Whisper API =====
async function processWithOpenAI(audioBlob, mimeType) {
    const apiKey = getOpenaiKey();
    const ext = mimeType.includes('webm') ? 'webm' : 'mp4';

    const formData = new FormData();
    formData.append('file', audioBlob, `recording.${ext}`);
    formData.append('model', 'whisper-1');
    formData.append('response_format', 'text');

    const response = await fetch(OPENAI_API_URL, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${apiKey}`,
        },
        body: formData,
    });

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const msg = errorData?.error?.message || `API request failed (${response.status})`;

        if (response.status === 401) {
            throw new Error('Invalid API key. Please check your OpenAI key in Settings.');
        }
        if (response.status === 429) {
            throw new Error('Rate limit reached. Please wait a moment and try again.');
        }
        if (response.status === 403) {
            throw new Error('API key does not have access. Please check your OpenAI key in Settings.');
        }
        throw new Error(msg);
    }

    const text = (await response.text()).trim();

    if (!text) {
        throw new Error('No speech was detected. Please try again and speak clearly into the microphone.');
    }

    return text;
}

// ===== Process Audio (router) =====
async function processAudio(audioBlob, mimeType) {
    try {
        const provider = getProvider();
        let text;

        if (provider === 'openai') {
            text = await processWithOpenAI(audioBlob, mimeType);
        } else {
            text = await processWithGemini(audioBlob, mimeType);
        }

        showResult(text);
    } catch (err) {
        if (err.name === 'TypeError' && err.message.includes('fetch')) {
            showError('Network error. Please check your internet connection and try again.');
        } else {
            showError(err.message);
        }
    }
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            const base64 = reader.result.split(',')[1];
            resolve(base64);
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

// ===== Result =====
function showResult(text) {
    els.resultText.textContent = text;
    addToHistory(text, elapsedSeconds);
    updateWordCount(text);
    setState('result');
    haptic('medium');
}

function updateWordCount(text) {
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    const chars = text.length;
    els.wordCount.textContent = `${words} word${words !== 1 ? 's' : ''} · ${chars} chars`;
}

async function copyResult() {
    const text = els.resultText.textContent;
    if (!text) return;

    try {
        await navigator.clipboard.writeText(text);
        els.copyBtn.classList.add('copied');
        els.copyBtn.querySelector('span').textContent = 'Copied!';
        showToast('Copied to clipboard');

        setTimeout(() => {
            els.copyBtn.classList.remove('copied');
            els.copyBtn.querySelector('span').textContent = 'Copy';
        }, 1500);
    } catch {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        showToast('Copied to clipboard');
    }
}

async function shareResult() {
    const text = els.resultText.textContent;
    if (!text) return;
    try {
        await navigator.share({ text });
    } catch (err) {
        if (err.name !== 'AbortError') showToast('Share failed');
    }
}

// ===== Error =====
function showError(message) {
    els.errorMessage.textContent = message;
    setState('error');
}

// ===== Event Listeners =====
els.recordBtn.addEventListener('click', () => { haptic('medium'); startRecording(); });
els.stopBtn.addEventListener('click', () => { haptic('heavy'); stopRecording(); });
els.copyBtn.addEventListener('click', () => { haptic('light'); copyResult(); });
els.shareBtn.addEventListener('click', () => { haptic('light'); shareResult(); });

els.newRecordingBtn.addEventListener('click', () => setState('idle'));

els.retryBtn.addEventListener('click', () => {
    if (lastAudioBlob) {
        setState('processing');
        processAudio(lastAudioBlob, lastAudioMimeType);
    } else {
        setState('idle');
    }
});

els.errorNewBtn.addEventListener('click', () => setState('idle'));

// Settings
els.settingsBtn.addEventListener('click', openSettings);
els.closeSettingsBtn.addEventListener('click', closeSettings);
els.settingsOverlay.addEventListener('click', (e) => {
    if (e.target === els.settingsOverlay) closeSettings();
});

els.providerGemini.addEventListener('click', () => updateProviderUI('gemini'));
els.providerOpenai.addEventListener('click', () => updateProviderUI('openai'));

els.saveSettingsBtn.addEventListener('click', () => {
    const provider = els.providerGemini.classList.contains('active') ? 'gemini' : 'openai';
    setProvider(provider);

    const geminiKey = els.apiKeyInput.value.trim();
    const openaiKey = els.openaiKeyInput.value.trim();

    if (provider === 'gemini' && !geminiKey) {
        showToast('Please enter a Gemini API key');
        return;
    }
    if (provider === 'openai' && !openaiKey) {
        showToast('Please enter an OpenAI API key');
        return;
    }

    if (geminiKey) saveApiKey(geminiKey);
    if (openaiKey) saveOpenaiKey(openaiKey);

    closeSettings();
    updateProviderBadge();
    showToast(`Saved — using ${provider === 'openai' ? 'OpenAI Whisper' : 'Gemini'}`);
});

els.toggleKeyVisibility.addEventListener('click', () => {
    const input = els.apiKeyInput;
    input.type = input.type === 'password' ? 'text' : 'password';
});

els.toggleOpenaiKeyVisibility.addEventListener('click', () => {
    const input = els.openaiKeyInput;
    input.type = input.type === 'password' ? 'text' : 'password';
});

// History
els.historyBtn.addEventListener('click', openHistory);
els.closeHistoryBtn.addEventListener('click', closeHistory);
els.historyOverlay.addEventListener('click', (e) => {
    if (e.target === els.historyOverlay) closeHistory();
});
els.clearHistoryBtn.addEventListener('click', () => {
    clearHistory();
    renderHistory();
    showToast('History cleared');
});

// Share — feature detect
if (navigator.share) {
    els.shareBtn.style.display = 'flex';
}

// Provider badge — init
updateProviderBadge();

// Word count — update on edit
els.resultText.addEventListener('input', () => {
    updateWordCount(els.resultText.textContent);
});

// ===== PWA Install Prompt =====
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (!localStorage.getItem('voicetype_install_dismissed')) {
        els.installBanner.classList.add('show');
    }
});

els.installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    els.installBanner.classList.remove('show');
});

els.dismissInstallBtn.addEventListener('click', () => {
    els.installBanner.classList.remove('show');
    localStorage.setItem('voicetype_install_dismissed', 'true');
});

// ===== PWA Registration =====
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => {});
    });
}
