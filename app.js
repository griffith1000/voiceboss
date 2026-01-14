// Voice Boss - GTD Automation for the AI Age
// Full pipeline: Voice → Whisper → GPT (with memory) → .ics + .seconds + .txt

// ============================================
// STATE MANAGEMENT
// ============================================

let state = {
    isRecording: false,
    mediaRecorder: null,
    audioChunks: [],
    recordingStartTime: null,
    timerInterval: null,
    
    // User settings (persisted in localStorage)
    userName: '',
    apiKey: '',
    assistantId: '',
    threadId: '', // For memory persistence
    
    // Current session outputs
    outputs: {
        calendar: { content: '', events: [] },
        seconds: { content: '', routines: [] },
        todoist: { content: '', tasks: [] },
        insights: [],
        transcript: '' // Store original voice transcript
    }
};

// ============================================
// INITIALIZATION
// ============================================

document.addEventListener('DOMContentLoaded', () => {
    loadSettings();
    updateUserDisplay();
    resetStatusItems();
});

function loadSettings() {
    state.userName = localStorage.getItem('voiceboss_userName') || '';
    state.apiKey = localStorage.getItem('voiceboss_apiKey') || '';
    state.assistantId = localStorage.getItem('voiceboss_assistantId') || '';
    state.threadId = localStorage.getItem('voiceboss_threadId') || '';
    
    // Populate settings form
    document.getElementById('inputUserName').value = state.userName;
    document.getElementById('inputApiKey').value = state.apiKey;
    document.getElementById('inputAssistantId').value = state.assistantId;
}

function saveSettings() {
    state.userName = document.getElementById('inputUserName').value.trim();
    state.apiKey = document.getElementById('inputApiKey').value.trim();
    state.assistantId = document.getElementById('inputAssistantId').value.trim();
    
    localStorage.setItem('voiceboss_userName', state.userName);
    localStorage.setItem('voiceboss_apiKey', state.apiKey);
    localStorage.setItem('voiceboss_assistantId', state.assistantId);
    
    updateUserDisplay();
    toggleSettings();
    
    // Show confirmation
    alert('Settings saved! Voice Boss is ready.');
}

function updateUserDisplay() {
    const display = state.userName || 'Guest User';
    document.getElementById('userName').textContent = display + (state.threadId ? ' • Memory Active' : '');
}

function toggleSettings() {
    const panel = document.getElementById('settingsPanel');
    panel.classList.toggle('visible');
}

function resetMemory() {
    if (confirm('This will clear your conversation history with Voice Boss AI. Continue?')) {
        state.threadId = '';
        localStorage.removeItem('voiceboss_threadId');
        updateUserDisplay();
        alert('Memory cleared. A new conversation will start on your next recording.');
    }
}

// ============================================
// AUDIO RECORDING
// ============================================

async function toggleRecording() {
    if (!state.apiKey) {
        alert('Please add your OpenAI API key in Settings first.');
        toggleSettings();
        return;
    }
    
    if (state.isRecording) {
        stopRecording();
    } else {
        await startRecording();
    }
}

async function startRecording() {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        
        state.mediaRecorder = new MediaRecorder(stream);
        state.audioChunks = [];
        
        state.mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) {
                state.audioChunks.push(event.data);
            }
        };
        
        state.mediaRecorder.onstop = async () => {
            const audioBlob = new Blob(state.audioChunks, { type: 'audio/webm' });
            stream.getTracks().forEach(track => track.stop());
            await processAudio(audioBlob);
        };
        
        state.mediaRecorder.start();
        state.isRecording = true;
        state.recordingStartTime = Date.now();
        
        // Update UI
        document.getElementById('recordBtn').classList.add('recording');
        document.getElementById('recordLabel').textContent = 'Tap to Stop';
        document.getElementById('recordTimer').classList.add('visible');
        
        // Start timer
        state.timerInterval = setInterval(updateTimer, 1000);
        
    } catch (error) {
        console.error('Error accessing microphone:', error);
        alert('Could not access microphone. Please allow microphone permissions.');
    }
}

function stopRecording() {
    if (state.mediaRecorder && state.isRecording) {
        state.mediaRecorder.stop();
        state.isRecording = false;
        
        // Update UI
        document.getElementById('recordBtn').classList.remove('recording');
        document.getElementById('recordLabel').textContent = 'Processing...';
        
        // Stop timer
        clearInterval(state.timerInterval);
    }
}

function updateTimer() {
    const elapsed = Math.floor((Date.now() - state.recordingStartTime) / 1000);
    const minutes = Math.floor(elapsed / 60).toString().padStart(2, '0');
    const seconds = (elapsed % 60).toString().padStart(2, '0');
    document.getElementById('recordTimer').textContent = `${minutes}:${seconds}`;
}

// ============================================
// AUDIO PROCESSING PIPELINE
// ============================================

async function processAudio(audioBlob) {
    resetStatusItems();
    document.getElementById('outputSection').classList.remove('visible');
    
    try {
        // Step 1: Transcribe with Whisper
        setStatusActive('status-transcribe');
        const transcript = await transcribeAudio(audioBlob);
        setStatusComplete('status-transcribe');
        
        if (!transcript || transcript.trim().length === 0) {
            throw new Error('No speech detected in recording');
        }
        
        // Step 2: Process with GPT (with memory)
        setStatusActive('status-process');
        const processed = await processWithGPT(transcript);
        setStatusComplete('status-process');
        
        // Step 3: Generate files
        setStatusActive('status-generate');
        generateOutputFiles(processed, transcript); // Pass transcript
        setStatusComplete('status-generate');
        
        // Show outputs
        displayOutputs();
        
    } catch (error) {
        console.error('Processing error:', error);
        setStatusError(error.message);
        document.getElementById('recordLabel').textContent = 'Tap to Record';
    }
}

// ============================================
// WHISPER TRANSCRIPTION
// ============================================

async function transcribeAudio(audioBlob) {
    const formData = new FormData();
    formData.append('file', audioBlob, 'recording.webm');
    formData.append('model', 'whisper-1');
    formData.append('language', 'en');
    
    const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${state.apiKey}`
        },
        body: formData
    });
    
    if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error?.message || 'Transcription failed');
    }
    
    const data = await response.json();
    return data.text;
}

// ============================================
// GPT PROCESSING WITH MEMORY (ASSISTANTS API)
// ============================================

async function processWithGPT(transcript) {
    // Check if we have a custom assistant or use built-in processing
    if (state.assistantId) {
        return await processWithAssistant(transcript);
    } else {
        return await processWithChatCompletion(transcript);
    }
}

// Option 1: Use OpenAI Assistants API (with memory via threads)
async function processWithAssistant(transcript) {
    const headers = {
        'Authorization': `Bearer ${state.apiKey}`,
        'Content-Type': 'application/json',
        'OpenAI-Beta': 'assistants=v2'
    };
    
    // Create or reuse thread for memory
    let threadId = state.threadId;
    if (!threadId) {
        const threadResponse = await fetch('https://api.openai.com/v1/threads', {
            method: 'POST',
            headers
        });
        const thread = await threadResponse.json();
        threadId = thread.id;
        state.threadId = threadId;
        localStorage.setItem('voiceboss_threadId', threadId);
        updateUserDisplay();
    }
    
    // Add message to thread
    await fetch(`https://api.openai.com/v1/threads/${threadId}/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            role: 'user',
            content: `Voice capture from ${state.userName || 'user'}:\n\n${transcript}\n\nProcess this and return structured JSON with calendar_events, seconds_routines, todoist_tasks, and strategic_insights.`
        })
    });
    
    // Run the assistant
    const runResponse = await fetch(`https://api.openai.com/v1/threads/${threadId}/runs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            assistant_id: state.assistantId
        })
    });
    const run = await runResponse.json();
    
    // Poll for completion
    let runStatus = run;
    while (runStatus.status === 'queued' || runStatus.status === 'in_progress') {
        await new Promise(resolve => setTimeout(resolve, 1000));
        const statusResponse = await fetch(`https://api.openai.com/v1/threads/${threadId}/runs/${run.id}`, {
            headers
        });
        runStatus = await statusResponse.json();
    }
    
    if (runStatus.status !== 'completed') {
        throw new Error('Assistant processing failed: ' + runStatus.status);
    }
    
    // Get the response
    const messagesResponse = await fetch(`https://api.openai.com/v1/threads/${threadId}/messages?limit=1`, {
        headers
    });
    const messages = await messagesResponse.json();
    const assistantMessage = messages.data[0].content[0].text.value;
    
    // Parse the response
    return parseGPTResponse(assistantMessage);
}

// Option 2: Use Chat Completions API (no memory, but works without assistant setup)
async function processWithChatCompletion(transcript) {
    const systemPrompt = getGTDSystemPrompt();
    
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${state.apiKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model: 'gpt-4o',
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: `Voice capture from ${state.userName || 'user'}:\n\n${transcript}` }
            ],
            temperature: 0.7
        })
    });
    
    if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error?.message || 'GPT processing failed');
    }
    
    const data = await response.json();
    const content = data.choices[0].message.content;
    
    return parseGPTResponse(content);
}

function getGTDSystemPrompt() {
    const today = new Date().toISOString().split('T')[0];
    
    return `You are Voice Boss, a GTD (Getting Things Done) automation system. Your job is to process voice captures and extract actionable items into organized outputs.

ANALYZE the voice transcript and extract:

1. CALENDAR EVENTS - Any appointments, meetings, scheduled activities with dates/times
2. SECONDS ROUTINES - Any timed sequences, routines, or interval-based activities (morning routine, workout, evening prep, etc.)
3. TODOIST TASKS - Any action items, to-dos, reminders, things to do
4. STRATEGIC INSIGHTS - Patterns noticed, compound moves identified, suggestions for optimization

RESPOND with valid JSON in this exact format:
{
  "calendar_events": [
    {
      "title": "Event name",
      "date": "YYYY-MM-DD",
      "start_time": "HH:MM",
      "end_time": "HH:MM",
      "location": "optional location",
      "description": "optional details",
      "recurrence": "optional: WEEKLY, DAILY, MONTHLY",
      "recurrence_day": "optional: MO,TU,WE,TH,FR,SA,SU for weekly",
      "recurrence_until": "optional: YYYY-MM-DD end date"
    }
  ],
  "seconds_routines": [
    {
      "name": "Routine name",
      "intervals": [
        {"name": "Step 1", "duration": 60},
        {"name": "Step 2", "duration": 120}
      ]
    }
  ],
  "todoist_tasks": [
    {
      "content": "Task description",
      "due": "optional: today, tomorrow, YYYY-MM-DD",
      "priority": 1-4,
      "project": "optional project name"
    }
  ],
  "strategic_insights": [
    "Insight 1: observation or suggestion",
    "Insight 2: compound move identified"
  ]
}

CRITICAL RULES FOR CALENDAR EVENTS:

**DATE/TIME PARSING:**
Today is: ${today}
- "tomorrow" → ${new Date(Date.now() + 86400000).toISOString().split('T')[0]}
- "next Monday" → [upcoming Monday]
- "every Thursday" → recurrence: WEEKLY, recurrence_day: TH
- "daily" → recurrence: DAILY
- "weekly" → recurrence: WEEKLY
- "at 9am" → start_time: "09:00"
- "at 2:30pm" → start_time: "14:30"

**DURATION ESTIMATES:**
- Phone call → 30 minutes
- Meeting → 60 minutes
- VO2 max test → 90 minutes
- Quick check-in → 15 minutes
- Strategic session → 90-120 minutes
- If not specified → default 60 minutes

**RECURRENCE:**
Listen for these phrases:
- "every [day]" → WEEKLY with that day
- "weekly" → WEEKLY
- "daily" → DAILY
- "every week" → WEEKLY
- "monthly" → MONTHLY

Example: "every Thursday at 5pm"
{
  "title": "Event",
  "date": "2026-01-16",  // Next Thursday
  "start_time": "17:00",
  "end_time": "18:00",
  "recurrence": "WEEKLY",
  "recurrence_day": "TH"
}

CRITICAL RULES FOR ROUTINES:
- Duration is in SECONDS (not minutes!)
- Quick task (1-2 min): duration: 60-120
- Normal task (3-5 min): duration: 180-300
- Longer task (10+ min): duration: 600+
- Example: "hang clothes" = 180 (3 minutes)
- Example: "charge devices" = 120 (2 minutes)
- Example: "lock doors" = 60 (1 minute)

GENERAL RULES:
- Extract dates relative to today: ${today}
- For routines, estimate reasonable durations based on the task complexity
- Identify compound moves (single actions that achieve multiple goals)
- Note any patterns or recurring themes
- If something is ambiguous, make a reasonable interpretation
- Always return valid JSON, even if some arrays are empty
- Durations must be integers (whole numbers) in seconds
- PAY ATTENTION TO RECURRING EVENTS - don't miss "every", "weekly", "daily"

EXAMPLES:

User says: "Set up weekly mastermind calls every Thursday at 5pm"
You extract:
{
  "calendar_events": [{
    "title": "Mastermind Call",
    "date": "2026-01-16",
    "start_time": "17:00",
    "end_time": "18:00",
    "recurrence": "WEEKLY",
    "recurrence_day": "TH",
    "description": "Weekly mastermind group call"
  }]
}

User says: "Daily standup at 9am starting tomorrow"
You extract:
{
  "calendar_events": [{
    "title": "Daily Standup",
    "date": "${new Date(Date.now() + 86400000).toISOString().split('T')[0]}",
    "start_time": "09:00",
    "end_time": "09:15",
    "recurrence": "DAILY",
    "description": "Daily team standup"
  }]
}

User says: "Tonight: hang clothes, charge all devices, lock doors"
You extract:
{
  "seconds_routines": [{
    "name": "Evening Routine", 
    "intervals": [
      {"name": "Hang clothes in closet", "duration": 180},
      {"name": "Charge all devices", "duration": 120},
      {"name": "Lock all doors", "duration": 60}
    ]
  }]
}

User says: "Tomorrow at 2pm call with Sarah"
You extract:
{
  "calendar_events": [{
    "title": "Call with Sarah",
    "date": "${new Date(Date.now() + 86400000).toISOString().split('T')[0]}",
    "start_time": "14:00",
    "end_time": "14:30"
  }]
}`;
}

function parseGPTResponse(content) {
    // Try to extract JSON from the response
    let jsonStr = content;
    
    // Look for JSON in code blocks
    const jsonMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) {
        jsonStr = jsonMatch[1];
    }
    
    // Try to find JSON object
    const objectMatch = jsonStr.match(/\{[\s\S]*\}/);
    if (objectMatch) {
        jsonStr = objectMatch[0];
    }
    
    try {
        const parsed = JSON.parse(jsonStr);
        return {
            calendar: parsed.calendar_events || [],
            seconds: parsed.seconds_routines || [],
            todoist: parsed.todoist_tasks || [],
            insights: parsed.strategic_insights || []
        };
    } catch (e) {
        console.error('JSON parse error:', e);
        // Return empty structure if parsing fails
        return {
            calendar: [],
            seconds: [],
            todoist: [],
            insights: ['Could not parse response. Please try again.']
        };
    }
}

// ============================================
// FILE GENERATION
// ============================================

function generateOutputFiles(processed, transcript) {
    // Store the original transcript
    state.outputs.transcript = transcript || '';
    
    // Debug logging - see what GPT actually returned
    console.log('🤖 GPT RESPONSE:', processed);
    console.log('📅 Calendar events:', processed.calendar);
    console.log('⏱️ Seconds routines:', processed.seconds);
    console.log('📋 Todoist tasks:', processed.todoist);
    
    // Generate ICS file content
    state.outputs.calendar = {
        events: processed.calendar,
        content: generateICS(processed.calendar)
    };
    
    // Generate Seconds file content
    state.outputs.seconds = {
        routines: processed.seconds,
        content: generateSecondsJSON(processed.seconds)
    };
    
    // Generate Todoist text content
    state.outputs.todoist = {
        tasks: processed.todoist,
        content: generateTodoistText(processed.todoist)
    };
    
    // Store insights
    state.outputs.insights = processed.insights;
}

function generateICS(events) {
    if (!events || events.length === 0) {
        return '';
    }
    
    // Start with calendar headers and VTIMEZONE (required for Apple Calendar)
    let ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Voice Boss//GTD Automation//EN
CALSCALE:GREGORIAN
METHOD:PUBLISH
X-WR-CALNAME:Voice Boss Captures
X-WR-TIMEZONE:America/Los_Angeles
BEGIN:VTIMEZONE
TZID:America/Los_Angeles
BEGIN:DAYLIGHT
TZOFFSETFROM:-0800
TZOFFSETTO:-0700
DTSTART:19700308T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
TZNAME:PDT
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:-0700
TZOFFSETTO:-0800
DTSTART:19701101T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
TZNAME:PST
END:STANDARD
END:VTIMEZONE
`;
    
    // Add each event
    events.forEach((event, index) => {
        const uid = `voiceboss-${Date.now()}-${index}@level99os.local`;
        const now = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
        
        // Format date/time with TZID for local timezone
        let dtstart = event.date.replace(/-/g, '');
        let dtend = event.date.replace(/-/g, '');
        
        if (event.start_time) {
            // Add time with TZID reference
            const startTime = event.start_time.replace(':', '') + '00';
            dtstart = `DTSTART;TZID=America/Los_Angeles:${dtstart}T${startTime}`;
            
            if (event.end_time) {
                const endTime = event.end_time.replace(':', '') + '00';
                dtend = `DTEND;TZID=America/Los_Angeles:${dtend}T${endTime}`;
            } else {
                // Default 1 hour duration
                const endHour = (parseInt(event.start_time.split(':')[0]) + 1).toString().padStart(2, '0');
                const endMin = event.start_time.split(':')[1];
                dtend = `DTEND;TZID=America/Los_Angeles:${dtend}T${endHour}${endMin}00`;
            }
        } else {
            // All-day event
            dtstart = `DTSTART;VALUE=DATE:${dtstart}`;
            dtend = `DTEND;VALUE=DATE:${dtend}`;
        }
        
        ics += `BEGIN:VEVENT
UID:${uid}
DTSTAMP:${now}
${dtstart}
${dtend}
SUMMARY:${escapeICS(event.title)}
`;
        
        // Add recurrence rule if specified
        if (event.recurrence) {
            let rrule = `RRULE:FREQ=${event.recurrence}`;
            
            if (event.recurrence === 'WEEKLY' && event.recurrence_day) {
                rrule += `;BYDAY=${event.recurrence_day}`;
            }
            
            if (event.recurrence_until) {
                const until = event.recurrence_until.replace(/-/g, '') + 'T235959Z';
                rrule += `;UNTIL=${until}`;
            }
            
            ics += `${rrule}\n`;
        }
        
        if (event.location) {
            ics += `LOCATION:${escapeICS(event.location)}\n`;
        }
        if (event.description) {
            ics += `DESCRIPTION:${escapeICS(event.description)}\n`;
        }
        
        // Add status and sequence for Apple Calendar
        ics += `STATUS:CONFIRMED
SEQUENCE:0
END:VEVENT
`;
    });
    
    ics += 'END:VCALENDAR';
    return ics;
}

function escapeICS(text) {
    return text
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\n/g, '\\n');
}

function generateSecondsJSON(routines) {
    if (!routines || routines.length === 0) {
        return '';
    }
    
    // ✅ REAL SECONDS FORMAT - matches actual working .seconds files
    // This is the COMPLETE structure that Seconds app actually uses
    
    function generateUUID() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16).toUpperCase();
        });
    }
    
    // Color mapping (Seconds uses integers 0-9, not hex codes!)
    // Based on the real file:
    // 0 = gray/neutral (for headers/blocks)
    // 1 = red (main exercises)
    // 2 = orange (prep/transition)
    // 3 = yellow (accessories)
    // 4 = green
    // 5 = teal (mental work)
    // 6 = blue (rest periods)
    // 7 = purple (nutrition)
    // 8 = pink (prep)
    // 9 = brown (grip/intensity)
    
    const defaultMusic = {
        query: {},
        shuffle: false,
        persist: false,
        volume: 1,
        resume: false
    };
    
    // Convert routines to Seconds format
    const items = routines.map(routine => {
        const intervals = routine.intervals.map((interval, index) => {
            // Cycle through colors 1-10 for visual variety!
            const color = (index % 10) + 1;
            
            return {
                split: false,
                duration: interval.duration,
                halfwayAlert: false,
                music: defaultMusic,
                indefinite: false,
                ducked: false,
                splitRest: 0,
                color: color,  // ✨ Cycles: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 1, 2...
                rest: false,
                name: interval.name
            };
        });
        
        return {
            soundScheme: 10,
            intervalRest: {
                halfwayAlert: false,
                name: "Rest",
                music: defaultMusic,
                color: 0,
                duration: 0,
                splitRest: 0,
                ducked: false,
                rest: true,
                indefinite: false,
                split: false
            },
            identifier: generateUUID(),
            numberOfSets: 1,
            setRest: {
                halfwayAlert: false,
                name: "Rest",
                music: defaultMusic,
                color: 4,
                duration: 0,
                splitRest: 0,
                ducked: false,
                rest: true,
                indefinite: false,
                split: false
            },
            cooldown: {
                split: false,
                duration: 0,
                halfwayAlert: false,
                music: defaultMusic,
                indefinite: false,
                ducked: false,
                splitRest: 0,
                color: 0,
                rest: false,
                name: "Complete"
            },
            type: 3,
            name: routine.name,
            intervals: intervals,
            group: false,
            warmup: {
                split: false,
                duration: 0,
                halfwayAlert: false,
                music: defaultMusic,
                indefinite: false,
                ducked: false,
                splitRest: 0,
                color: 0,
                rest: false,
                name: "Start"
            },
            activity: 0,
            notes: "",
            random: false,
            music: defaultMusic,
            overrun: false
        };
    });
    
    // Wrap in root structure
    const secondsData = {
        items: items,
        identifier: generateUUID(),
        name: "Voice Boss Export"
    };
    
    return JSON.stringify(secondsData, null, 2);
}

function generateTodoistText(tasks) {
    if (!tasks || tasks.length === 0) {
        return '';
    }
    
    let text = '# Tasks from Voice Boss\n\n';
    
    tasks.forEach(task => {
        let line = `- ${task.content}`;
        
        if (task.due) {
            line += ` @${task.due}`;
        }
        if (task.priority && task.priority <= 4) {
            line += ` p${task.priority}`;
        }
        if (task.project) {
            line += ` #${task.project.replace(/\s+/g, '_')}`;
        }
        
        text += line + '\n';
    });
    
    return text;
}

// ============================================
// DISPLAY & DOWNLOAD
// ============================================

function displayOutputs() {
    // Calendar
    const calEvents = state.outputs.calendar.events;
    document.getElementById('calendarCount').textContent = `${calEvents.length} event${calEvents.length !== 1 ? 's' : ''}`;
    document.getElementById('calendarPreview').textContent = calEvents.length > 0 
        ? calEvents.map(e => `📅 ${e.title} - ${e.date}${e.start_time ? ' @ ' + e.start_time : ''}`).join('\n')
        : 'No events detected';
    
    // Seconds
    const secRoutines = state.outputs.seconds.routines;
    document.getElementById('secondsCount').textContent = `${secRoutines.length} routine${secRoutines.length !== 1 ? 's' : ''}`;
    document.getElementById('secondsPreview').textContent = secRoutines.length > 0
        ? secRoutines.map(r => `⏱️ ${r.name} (${r.intervals.length} steps)`).join('\n')
        : 'No routines detected';
    
    // Todoist
    const tdTasks = state.outputs.todoist.tasks;
    document.getElementById('todoistCount').textContent = `${tdTasks.length} task${tdTasks.length !== 1 ? 's' : ''}`;
    document.getElementById('todoistPreview').textContent = tdTasks.length > 0
        ? tdTasks.map(t => `☐ ${t.content}`).join('\n')
        : 'No tasks detected';
    
    // Insights
    const insights = state.outputs.insights;
    const insightsList = document.getElementById('insightsList');
    if (insights.length > 0) {
        insightsList.innerHTML = insights.map(insight => `
            <div class="insight-item">
                <span class="insight-bullet">→</span>
                <span class="insight-text">${insight}</span>
            </div>
        `).join('');
        document.getElementById('insightsCard').style.display = 'block';
    } else {
        document.getElementById('insightsCard').style.display = 'none';
    }
    
    // Transcript - show FULL text (no truncation)
    const transcript = state.outputs.transcript;
    if (transcript && transcript.length > 0) {
        document.getElementById('transcriptPreview').textContent = transcript;
        document.getElementById('transcriptCard').style.display = 'block';
    } else {
        document.getElementById('transcriptCard').style.display = 'none';
    }
    
    // Show output section
    document.getElementById('outputSection').classList.add('visible');
    document.getElementById('recordLabel').textContent = 'Tap to Record';
}

function downloadFile(type) {
    let content, filename, mimeType;
    
    switch (type) {
        case 'calendar':
            content = state.outputs.calendar.content;
            filename = `voiceboss-events-${getDateString()}.ics`;
            mimeType = 'text/calendar';
            break;
        case 'seconds':
            content = state.outputs.seconds.content;
            filename = `voiceboss-routines-${getDateString()}.seconds`;
            mimeType = 'application/json';
            break;
        case 'todoist':
            content = state.outputs.todoist.content;
            filename = `voiceboss-tasks-${getDateString()}.txt`;
            mimeType = 'text/plain';
            break;
        case 'transcript':
            content = state.outputs.transcript;
            filename = `voiceboss-transcript-${getDateString()}.txt`;
            mimeType = 'text/plain';
            break;
    }
    
    if (!content) {
        alert('No content to download');
        return;
    }
    
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function copyToClipboard(type) {
    let content;
    
    switch (type) {
        case 'calendar':
            content = state.outputs.calendar.content;
            break;
        case 'seconds':
            content = state.outputs.seconds.content;
            break;
        case 'todoist':
            content = state.outputs.todoist.content;
            break;
        case 'transcript':
            content = state.outputs.transcript;
            break;
    }
    
    if (!content) {
        alert('No content to copy');
        return;
    }
    
    navigator.clipboard.writeText(content).then(() => {
        alert('Copied to clipboard!');
    }).catch(err => {
        console.error('Copy failed:', err);
        alert('Copy failed. Please try again.');
    });
}

function shareText(type) {
    let content, title;
    
    switch (type) {
        case 'transcript':
            content = state.outputs.transcript;
            title = 'Voice Boss Transcript';
            break;
        default:
            alert('Share not supported for this type');
            return;
    }
    
    if (!content) {
        alert('No content to share');
        return;
    }
    
    // Check if Web Share API is available
    if (navigator.share) {
        navigator.share({
            title: title,
            text: content
        }).catch(err => {
            console.error('Share failed:', err);
        });
    } else {
        // Fallback to copy
        copyToClipboard(type);
        alert('Share not available. Text copied to clipboard instead!');
    }
}

function getDateString() {
    return new Date().toISOString().split('T')[0];
}

function newSession() {
    // Reset outputs
    state.outputs = {
        calendar: { content: '', events: [] },
        seconds: { content: '', routines: [] },
        todoist: { content: '', tasks: [] },
        insights: []
    };
    
    // Hide outputs, reset UI
    document.getElementById('outputSection').classList.remove('visible');
    document.getElementById('recordTimer').classList.remove('visible');
    document.getElementById('recordTimer').textContent = '00:00';
    document.getElementById('recordLabel').textContent = 'Tap to Record';
    resetStatusItems();
    
    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ============================================
// STATUS UI HELPERS
// ============================================

function resetStatusItems() {
    document.querySelectorAll('.status-item').forEach(item => {
        item.classList.remove('active', 'complete', 'error');
        item.querySelector('.status-icon').classList.remove('spinner');
    });
}

function setStatusActive(id) {
    const item = document.getElementById(id);
    item.classList.add('active');
    item.querySelector('.status-icon').classList.add('spinner');
}

function setStatusComplete(id) {
    const item = document.getElementById(id);
    item.classList.remove('active');
    item.classList.add('complete');
    item.querySelector('.status-icon').classList.remove('spinner');
    item.querySelector('.status-icon').textContent = '✓';
}

function setStatusError(message) {
    document.querySelectorAll('.status-item.active').forEach(item => {
        item.classList.remove('active');
        item.classList.add('error');
        item.querySelector('.status-icon').classList.remove('spinner');
        item.querySelector('.status-icon').textContent = '✗';
    });
    alert('Error: ' + message);
}
