'use client';

import { useEffect, useRef } from 'react';
import { useSyncState } from '@react-live-view/runtime/client';
import { Controller, useForm, useWatch } from 'react-hook-form';

import type { ChatSubmission, ChatSubmissionResult } from './demoState.js';

interface ChatFormValues {
  readonly body: string;
  readonly kind: 'chat' | 'question';
}

interface PendingSubmission {
  readonly id: string;
  readonly resolve: () => void;
}

/**
 * React Hook Form stays entirely in the browser. A Session-local synchronized
 * binding carries a validated submission to the server component, which
 * dispatches it into the application-scoped chat reducer.
 */
export const ChatComposer = () => {
  const [, setSubmission] = useSyncState<ChatSubmission | null>(null, {
    id: 'demo:chat-submission',
  });
  const [submissionResult] = useSyncState<ChatSubmissionResult | null>(null, {
    id: 'demo:chat-submission-result',
  });
  const pendingSubmission = useRef<PendingSubmission | null>(null);

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<ChatFormValues>({
    defaultValues: {
      body: '',
      kind: 'chat',
    },
    mode: 'onTouched',
    reValidateMode: 'onChange',
    shouldFocusError: true,
  });

  const body = useWatch({ control, name: 'body' }) ?? '';

  useEffect(() => {
    const pending = pendingSubmission.current;

    if (pending === null || submissionResult === null || submissionResult.id !== pending.id) {
      return;
    }

    pendingSubmission.current = null;

    if (submissionResult.status === 'accepted') {
      reset();
      clearErrors();
    } else {
      setError('root.server', {
        type: 'server',
        message: submissionResult.message ?? 'The message could not be sent.',
      });
    }

    pending.resolve();
  }, [submissionResult, reset, clearErrors, setError]);

  const onSubmit = async (values: ChatFormValues): Promise<void> => {
    clearErrors('root.server');

    const submission: ChatSubmission = {
      id: crypto.randomUUID(),
      body: values.body.trim(),
      kind: values.kind,
    };

    await new Promise<void>((resolve) => {
      pendingSubmission.current = {
        id: submission.id,
        resolve,
      };

      setSubmission(submission);
    });
  };

  const bodyRegistration = register('body', {
    required: 'Write a message before sending.',
    minLength: {
      value: 2,
      message: 'Please enter at least two characters.',
    },
    maxLength: {
      value: 500,
      message: 'Messages can contain at most 500 characters.',
    },
    validate: (value) => value.trim().length > 0 || 'A message cannot contain only spaces.',
  });

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <div>
        <label htmlFor="chat-body" className="mb-1 block text-sm font-medium text-slate-700">
          Message
        </label>
        <textarea
          id="chat-body"
          rows={3}
          placeholder="Share an update with everyone…"
          aria-invalid={Boolean(errors.body)}
          aria-describedby={errors.body ? 'chat-body-error' : 'chat-body-help'}
          disabled={isSubmitting}
          {...bodyRegistration}
          className="w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
        />
        {errors.body ? (
          <p id="chat-body-error" role="alert" className="mt-1 text-xs text-rose-600">
            {errors.body.message}
          </p>
        ) : (
          <p id="chat-body-help" className="mt-1 text-xs text-slate-500">
            {body.length}/500 characters
          </p>
        )}
      </div>

      <div>
        <label htmlFor="chat-kind" className="mb-1 block text-sm font-medium text-slate-700">
          Message type
        </label>
        <Controller
          control={control}
          name="kind"
          rules={{ required: 'Choose a message type.' }}
          render={({ field, fieldState }) => (
            <>
              <select
                id="chat-kind"
                {...field}
                disabled={isSubmitting}
                aria-invalid={fieldState.invalid}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
              >
                <option value="chat">Chat message</option>
                <option value="question">Question</option>
              </select>
              {fieldState.error ? (
                <p role="alert" className="mt-1 text-xs text-rose-600">
                  {fieldState.error.message}
                </p>
              ) : null}
            </>
          )}
        />
      </div>

      {errors.root?.server ? (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {errors.root.server.message}
        </p>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">The form waits for the server reducer to accept the message.</p>
        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:cursor-wait disabled:opacity-60"
        >
          {isSubmitting ? 'Sending…' : 'Send message'}
        </button>
      </div>
    </form>
  );
};
