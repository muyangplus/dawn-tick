import { useEffect, useState } from 'react';
import type { Storage } from '@dawn-tick/core';
import { logWarn } from '../log.ts';
import { errorMessage } from './errors.ts';
import { loadFieldSuggestions, NO_SUGGESTIONS, type FieldSuggestions } from './field-suggestions.ts';

/** 表单打开时读一次可选用的教师与地点；读不到就只能手填，不影响表单。 */
export function useFieldSuggestions(storage: Storage, open: boolean): FieldSuggestions {
  const [suggestions, setSuggestions] = useState(NO_SUGGESTIONS);
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    loadFieldSuggestions(storage)
      .then((next) => {
        if (alive) setSuggestions(next);
      })
      .catch((cause: unknown) => logWarn('timetable', '读取可选教师与地点失败', { message: errorMessage(cause) }));
    return () => {
      alive = false;
    };
  }, [storage, open]);
  return suggestions;
}
