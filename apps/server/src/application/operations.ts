import type { IngestHealthResponse } from "@runprism/contracts";
import { DEFAULT_PROJECT_ID } from "./projects.js";

export interface OperationsRepository {
  ingestHealth(
    projectId: string,
    windowHours: number,
  ): Promise<IngestHealthResponse>;
}

export interface OperationsService {
  ingestHealth(
    windowHours?: number,
    projectId?: string,
  ): Promise<IngestHealthResponse>;
}

export class InvalidOperationsQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidOperationsQueryError";
  }
}

export function createOperationsService(
  repository: OperationsRepository,
  now: () => Date = () => new Date(),
): OperationsService {
  return {
    async ingestHealth(
      windowHours = 24,
      projectId = DEFAULT_PROJECT_ID,
    ) {
      if (
        !Number.isInteger(windowHours) ||
        windowHours < 1 ||
        windowHours > 168
      ) {
        throw new InvalidOperationsQueryError(
          "windowHours must be an integer from 1 to 168",
        );
      }
      return repository.ingestHealth(projectId, windowHours).then((response) => ({
        ...response,
        generatedAt: now().toISOString(),
      }));
    },
  };
}
