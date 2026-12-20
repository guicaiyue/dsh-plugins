// Feedback submission/thread wire DTOs (POST /feedback, GET /feedback/thread).

export interface FeedbackSubmitInput {
  content: string;
  threadKey?: string;
  context?: Record<string, unknown>;
}

export interface FeedbackSubmitBody {
  ok: true;
  threadKey: string;
  message?: string;
}

export interface FeedbackAttachment {
  url: string;
  file_name: string;
}

export interface FeedbackMessage {
  id: number;
  author: 'staff' | 'user';
  content: string;
  created_at: string;
  attachments: FeedbackAttachment[];
}

export interface FeedbackThread {
  id: number;
  thread_key: string;
  status: 'open' | 'closed';
  messages: FeedbackMessage[];
  created_at?: string;
  last_user_at?: string | null;
  last_staff_at?: string | null;
}

export interface FeedbackThreadBody {
  ok: true;
  thread: FeedbackThread;
}
