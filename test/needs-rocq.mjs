// For tests that start Rocq. GitHub's machines do not have it, and set CI.
export const needsRocq = { skip: process.env.CI ? 'needs Rocq' : false };
