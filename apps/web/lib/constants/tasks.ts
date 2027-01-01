// How a task repeats, as the API names it. Each list is held to the API's enum by `test_enum_parity.py`.

// The step it moves by.
export const TASK_REPEAT_UNITS = ['day', 'week', 'month', 'year'] as const;

export type TaskRepeatUnit = (typeof TASK_REPEAT_UNITS)[number];

// How a monthly task finds its day: the same date, or the same weekday of the month ("first Monday").
export const TASK_REPEAT_MONTH_BY = ['day', 'weekday'] as const;

export type TaskRepeatMonthBy = (typeof TASK_REPEAT_MONTH_BY)[number];

// What the next time is counted from: the planned day, or the day it was done.
export const TASK_REPEAT_FROM = ['due', 'done'] as const;

export type TaskRepeatFrom = (typeof TASK_REPEAT_FROM)[number];
