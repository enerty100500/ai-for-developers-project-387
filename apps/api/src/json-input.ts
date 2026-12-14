import type { ErrorRequestHandler, Response } from "express";

export function invalidInput(
  response: Response,
  message: string,
  fieldErrors?: Record<string, string>,
) {
  response.status(400).json({ code: "INVALID_INPUT", message, fieldErrors });
}

export const rejectInvalidJson: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  invalidInput(response, "Не удалось прочитать данные. Проверьте формат JSON.");
};
