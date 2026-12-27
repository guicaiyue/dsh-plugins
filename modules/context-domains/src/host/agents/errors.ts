export class AgentError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
    this.name = 'AgentError'
  }
}

export const badAgentRequest = (message: string): AgentError => new AgentError(400, 'bad-request', message)
export const unavailableAgentHost = (message: string): AgentError => new AgentError(503, 'host-unavailable', message)
