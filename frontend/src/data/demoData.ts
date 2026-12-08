// The assistant's only answer during the presentation, whatever is typed. Matches the fake students table,
// where status is stored as 'Active'.

import type { AssistantReply } from './sqlTools'

export const demoReply: AssistantReply = {
  title: 'Computer Science Retention Rate',
  text: 'This calculates the percent of Computer Science students who are still active at each yearly snapshot, so you can see how retention changes over the years.',
  sql: `SELECT snapshot_year AS label,
       ROUND(100.0 * SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END) / COUNT(*), 1) AS value
FROM students
WHERE major = 'Computer Science'
GROUP BY snapshot_year
ORDER BY snapshot_year;`,
}
