export class ModelOutputLimitError extends Error {
  readonly code = 'model_output_limit';
  constructor(
    message = 'The model reached its output limit before finishing the reply.',
  ) {
    super(message);
    this.name = 'ModelOutputLimitError';
  }
}
export function isModelOutputLimit(
  error: unknown,
): error is ModelOutputLimitError {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'model_output_limit'
  );
}
export class ModelContextLimitError extends Error {
  readonly code = 'context_length_exceeded';

  constructor() {
    super('The model context is full. Try a smaller message or reference file.');
  }
}
export function isContextLimit(error: { code?: unknown; message?: unknown } | undefined) {
  return ['context_length_exceeded', 'context_window_exceeded', 'input_too_long', 'prompt_too_long']
    .includes(String(error?.code)) ||
    (typeof error?.message === 'string' &&
      /maximum context length|context (?:length|window).{0,65}(?:exceed|too (?:long|large))|(?:prompt|input).{0,70}(?:too long|exceeds?.{0,45}(?:tokens?|limit|context))|too many input tokens/i.test(error.message));
}
