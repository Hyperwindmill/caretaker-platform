/** An error with an HTTP status, thrown by services and turned into JSON by the app. */
export class ServiceError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new ServiceError(404, `${what} not found`);
export const badRequest = (message: string) => new ServiceError(400, message);
export const conflict = (message: string) => new ServiceError(409, message);
export const forbidden = (message: string) => new ServiceError(403, message);
