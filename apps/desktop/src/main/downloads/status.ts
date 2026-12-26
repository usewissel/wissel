/** The refusal of a response whose status a download does not take, with what the host tells of it. */
export class StatusError extends Error {
  constructor(
    readonly status: number,
    url: string,
    message = `${url} answered with the status ${status}`
  ) {
    super(message);
  }
}
