'use strict';

import { DEFAULTS, new_state, quality, targets, integerize, needs_apply } from 'mwan3_autobalancer.model';

function check(cond, msg) {
	if (!cond) {
		printf('FAIL: %s\n', msg);
		exit(1);
	}
	printf('ok: %s\n', msg);
}

function sum(a) {
	let s = 0;
	for (let x in a)
		s += x;
	return s;
}

check(targets([{ base: 1, q: 1 }, { base: 1, q: null }], 20) == null, 'missing telemetry -> targets null');

let w = integerize(targets([{ base: 1, q: 1 }, { base: 1, q: 1 }], 20), 20);
check(length(w) == 2 && w[0] == 10 && w[1] == 10, 'equal links -> 10/10');
check(integerize([1, 1, 1], 2) == null, 'total < members -> null');
let w3 = integerize([2.8, 0.1, 0.1], 3);
check(w3 != null && sum(w3) == 3 && w3[0] >= 1 && w3[1] >= 1 && w3[2] >= 1, 'rounding preserves total and min 1');
let w4 = integerize([19.8, 0.2], 20);
check(length(w4) == 2 && w4[0] == 19 && w4[1] == 1, 'small share keeps min 1');
check(integerize([10, 10], 20) != null && sum(integerize([10, 10], 20)) == 20, 'exact weights sum to total');

let st = new_state();
check(quality({ latency: 1, loss: 0 }, st, DEFAULTS) == 1, 'first sample is healthy');
check(quality({ latency: 2, loss: 0 }, st, DEFAULTS) == 1, 'min_base ignores 1-2ms noise');
check(quality({ latency: 0, loss: 0 }, new_state(), DEFAULTS) == null, 'zero latency -> no data');
check(quality({ latency: 20, loss: 4 }, new_state(), DEFAULTS) == 1, 'loss below free threshold -> q=1');

check(needs_apply([10, 10], [9, 11], 20, 1.0), 'deviation >= hysteresis triggers apply');
check(!needs_apply([10, 10], [10.4, 9.6], 20, 1.0), 'deviation below hysteresis does not apply');

printf('ALL MODEL TESTS PASSED\n');
