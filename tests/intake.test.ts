import { describe, expect, it } from 'vitest';
import {
  countQuestionsAsked,
  MAX_INTAKE_QUESTIONS,
  normalizeIntakeTurn,
} from '../worker/gemini/intake';

describe('intake state machine', () => {
  it('counts only agent question turns', () => {
    const count = countQuestionsAsked([
      { role: 'user', content: 'Prep for DB exam' },
      { role: 'agent', content: JSON.stringify({ kind: 'question', text: 'When is it?' }) },
      { role: 'user', content: 'Next Friday' },
      { role: 'agent', content: JSON.stringify({ kind: 'smalltalk', text: 'Understood.' }) },
      { role: 'agent', content: JSON.stringify({ kind: 'question', text: 'Which chapters?' }) },
      { role: 'agent', content: 'not valid json' },
    ]);
    expect(count).toBe(2);
  });

  it('preserves a question turn while under the 5-question cap', () => {
    const raw = JSON.stringify({
      kind: 'question',
      text: 'When is your databases exam?',
      question: {
        topic: 'deadline',
        hint: 'Give a date or day of week.',
        chips: ['This Friday', 'Next Monday'],
      },
    });
    const turn = normalizeIntakeTurn(raw, 2, 'Prep for DB exam');
    expect(turn.kind).toBe('question');
    expect(turn.question?.topic).toBe('deadline');
    expect(turn.question?.chips).toEqual(['This Friday', 'Next Monday']);
  });

  it('enforces the 5-question cap by coercing a 6th question into a proposal', () => {
    const raw = JSON.stringify({
      kind: 'question',
      text: 'One more question?',
      question: { topic: 'context', hint: 'Extra detail' },
    });
    const turn = normalizeIntakeTurn(raw, MAX_INTAKE_QUESTIONS, 'Prep for DB exam');
    expect(turn.kind).toBe('proposal');
    expect(turn.proposal).toBeDefined();
    expect(turn.proposal!.subtasks.length).toBeGreaterThanOrEqual(1);
    expect(turn.proposal!.questions_remaining).toBe(0);
    expect(turn.proposal!.assumptions?.length).toBeGreaterThanOrEqual(1);
  });

  it('sanitizes partial or malformed proposal fields safely', () => {
    const raw = JSON.stringify({
      kind: 'proposal',
      text: 'Here is the plan.',
      proposal: {
        title: 'DB exam prep',
        subtasks: [
          { title: 'Review ch.4', est_raw_min: 9999, category: 'Study', complexity: 9, targets: ['invalid'] },
        ],
        calendar_blocks: [],
        questions_remaining: 2,
      },
    });
    const turn = normalizeIntakeTurn(raw, 3, 'Fallback');
    expect(turn.kind).toBe('proposal');
    expect(turn.proposal?.subtasks[0].est_raw_min).toBe(600);
    expect(turn.proposal?.subtasks[0].complexity).toBe(5);
    expect(turn.proposal?.subtasks[0].category).toBe('study');
    expect(turn.proposal?.subtasks[0].targets).toEqual(['tasks', 'calendar']);
    expect(turn.proposal?.questions_remaining).toBe(0);
  });
});
