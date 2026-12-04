# TaskFlow AI Features Guide (Dual-Engine Gemini + Groq)

TaskFlow integrates both **Google Gemini** (`@google/generative-ai`) and **Groq** (`groq-sdk`) in parallel on the Express backend (`backend/controllers/aiController.js`). All AI routes are protected by Firebase ID token authentication (`authenticateUser`), keep API keys strictly server-side, tolerate independent provider failures (if one engine errors or times out, the other still succeeds with HTTP 200), and **require explicit user confirmation** before writing changes to Cloud Firestore.

---

## Metrics & Evaluation Transparency

Every comparison card displays three metrics:

| Column / Label | How It Is Produced | Important Note |
|---|---|---|
| **Speed (Measured)** | Server-side wall-clock latency (`Date.now()`) in milliseconds (`ms` and `s`) per provider request. | Genuine measured API round-trip latency. |
| **Quality / Structure Check** | Deterministic `1.0 – 10.0` heuristic calculated by `aiController.js` checking JSON schema completeness, field population, task ID coverage, and valid enums. | **Automated structural check** — not a human ground-truth benchmark. |
| **Clarity Check** | Deterministic `1.0 – 10.0` heuristic checking rationale specificity, length, and readability. | **Automated readability check** — subject to user review. |

---

## The 5 Integrated AI Workspace Features (+ AI Assistant)

### 1. Smart AI Task Manager (`smart-manager`)
- **Frontend:** `frontend/src/pages/user/SmartTaskManagerPage.tsx`
- **Backend Endpoints:** `POST /api/ai/compare-next-task` and `POST /api/ai/compare-prioritize`
- **Capabilities:**
  - Reads live pending workspace tasks, due dates, current priorities, and overdue flags from `TaskContext`.
  - Runs Google Gemini and Groq simultaneously to determine **"What Should I Do Next?"** (`urgencyScore` 1–10 + rationale) and an ordered **Priority-Ranked Queue** with per-task explanations.
  - Shows KPI summary cards, workload priority distribution bar, real overdue/deadline smart nudges, a **"Why this priority?"** modal, and explicit **"Apply Suggested Priority"** / **"Apply Plan"** actions saved via `updateTask`.

### 2. AI Task Breakdown (`task-breakdown`)
- **Frontend:** `frontend/src/pages/user/TaskBreakdownPage.tsx`
- **Backend Endpoint:** `POST /api/ai/compare-breakdown`
- **Payload:** `{ title, description?, complexity: 'Simple' | 'Moderate' | 'Complex', dueDate? }`
- **Capabilities:**
  - Lets users pick an existing pending task or describe a new complex goal.
  - Compares Gemini and Groq decompositions side by side with ordered steps, notes, `estimatedMinutes`, `suggestedPriority`, and `suggestedDueDate`.
  - Supports inline editing of every step, toggling completion checkboxes, opening a single subtask in `TaskModal` (`+ Add Task`), or batch-saving all subtasks to Firestore (`Add All Subtasks to Workspace`).

### 3. TaskSense AI (`tasksense`)
- **Frontend:** `frontend/src/pages/user/TaskSensePage.tsx`
- **Backend Endpoint:** `POST /api/ai/tasksense/compare`
- **Payload:** `{ taskDescription, experienceLevel: 'Beginner' | 'Intermediate' | 'Advanced', additionalRequirements?, taskContext? }`
- **Capabilities:**
  - Inspects a selected workspace task (or custom description) alongside live workspace metrics (`pendingCount`, `overdueCount`, `completedCount`).
  - Produces `estimated_hours` (`minimum`–`maximum`), `difficulty`, `effort`, `complexity`, `required_skills`, `required_resources`, `risk_warnings`, `workload_insights`, `recommendations`, and `assumptions`.
  - Displays a side-by-side comparison matrix and lets users explicitly save `estimatedHours` back onto the selected Firestore task or open a prefilled task modal.

### 4. Task Description Improver (`description-improver`)
- **Frontend:** `frontend/src/pages/user/TaskDescriptionImproverPage.tsx`
- **Backend Endpoint:** `POST /api/ai/compare-improve-description`
- **Payload:** `{ description, focus: 'balanced' | 'clarity' | 'details' | 'actionable', taskTitle? }`
- **Capabilities:**
  - Accepts custom rough notes or loads an existing task's description without modifying it automatically.
  - Compares Gemini and Groq rewrites alongside 5 quality indicators (`Grammar`, `Clarity`, `Professional tone`, `Sentence structure`, `Actionability`) and key highlights.
  - Provides an editable output draft, **Copy Text**, **Create New Task**, and **Apply to Task** confirmation controls.

### 5. ActionIQ AI (`actioniq`)
- **Frontend:** `frontend/src/pages/user/ActionIQPage.tsx`
- **Backend Endpoint:** `POST /api/ai/compare-actioniq`
- **Payload:** `{ mode: 'workspace' | 'notes', tasks?, notesText? }`
- **Capabilities:**
  - Supports two modes: **Analyze Pending Tasks** (recommends follow-up or unblocking actions across your live task queue) and **Extract From Meeting / Notes** (extracts concrete action items from unstructured text).
  - Returns action titles, descriptions, `"Why it matters"` (`reason`), assignees, deadlines, and priorities.
  - Allows checkbox multi-selection, inline editing of title/description/assignee/deadline/priority, and batch conversion (**Create Selected Tasks**) into real Firestore tasks.

### Classic AI Assistant (`ai-assistant`)
- **Frontend:** `frontend/src/pages/user/AIAssistantPage.tsx`
- Preserved alongside the 5 AI Workspace tools for quick access to focused side-by-side `AINextTaskPanel` and `AIPrioritizePanel` widgets.

---

## Server Environment Variables Required

Set both keys in `backend/.env` (and in Render Environment Variables for deployment):

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash

GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=qwen/qwen3.8-27b
```

If one key is missing or returns an upstream rate limit/timeout, the backend logs the provider error in that provider's card (`status: "error"`) while returning valid results from the working provider.
