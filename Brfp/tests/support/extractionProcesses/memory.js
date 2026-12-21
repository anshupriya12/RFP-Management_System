// An extraction process that keeps allocating until it hits its heap limit.
const keep = [];
for (;;) keep.push(new Array(1e6).fill(Math.random()));
