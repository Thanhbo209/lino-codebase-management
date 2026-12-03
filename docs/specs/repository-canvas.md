# Repository canvas

The authenticated route `/dashboard/analyses/[analysisId]` reads a validated
parser result from the analysis record. File and dependency rows are also
stored in the workspace-scoped `files` and `edges` tables. The canvas derives
folder groups, labels, display metrics, and edge endpoints from that result;
there is no checked-in preview dataset.

The dashboard accepts public GitHub repository URLs. The pipeline records the
commit SHA, downloads a bounded archive without a GitHub token, parses it with
the standalone parser, and reports progress through a private, workspace-
authorized Realtime channel. Failed and stale runs remain visible in the
dashboard, and reruns are started explicitly from an analysis.
Queued work starts independently of the live channel; subscriptions and
reconnections reconcile against stored progress, and the open progress page
reevaluates staleness as time passes.

Folder folding begins at a threshold of two files. Each threshold pass starts
from the parser's original folder/file assignments, processes directory depths
from deepest to shallowest, and merges undersized groups into their parent. The
threshold increases only while the result exceeds 24 nodes, preserving the
folder hierarchy while keeping the map readable.

When a group opens, its file rows are shown in a scrollable panel capped at six
visible rows. Edges reconnect to visible file rows as the list scrolls. Folded
or expanded edge endpoints are derived from the parser's edge list. Selecting
or hovering a folder or file highlights it, its connections, and the directly
connected visible endpoints.
Connections from the same source node share a muted cool-toned color, keeping
outgoing relationships grouped without assigning a unique bright color to each
edge.

The right-hand detail pane is always part of the three-column layout. Its
Structure tab starts with repository counts and ranked file lists, then shows
an extracted route table, file relationships, or folder file-type counts when
selected. Route paths and methods are emitted only when recoverable from a
framework convention or parsed decorator. Route source paths select the
corresponding file on the map. The Explanation tab is an intentional empty
state; changing selection does not reset the active tab.

The parser checks Next.js, NestJS, then React in a fixed order and applies only
the first matching adapter. Framework role names and their display order live
in a lightweight taxonomy module separate from the parser adapters. The
dashboard rail dims files outside the selected role; file-type counts remain
available in a collapsed section. Files not matched by a convention retain the
generic `Source files` role. Routes and file roles are stored with the analysis
and in the workspace-scoped `routes` and `file_roles` tables.

On desktop, the detail pane can be widened with its expand control or by
dragging the divider; the divider also supports keyboard resizing. The left
file-type list starts collapsed and, when expanded, shows the file count for
each extension in the parser output, with a distinct color marker for common
TypeScript and JavaScript extensions. The repository summary shows skipped and
unresolved counts, ranks incoming and outgoing dependencies, and initially
shows ten paths per ranked list with a control to reveal the rest.

The file-type rail dims nonmatching files and connections without removing
them; expanded folder panels show how many files match the active extension.
Selected files can show their blast radius or dependency chain, each traversed
two levels from the shared edge list. The collapsed Insights section reports
unimported reading starts (excluding recognized convention entry points),
iteratively detected import cycles, unusually high fan-in (at least ten and
above the 75th-percentile-plus-IQR threshold), and files longer than 500 lines.
These findings are computed locally from the parser output.

Canvas and detail-pane labels use a 12px minimum size, with headings and key
values enlarged for readability.

Auto-placed nodes preserve an edge gutter for dependency paths. Partially
visible file rows retain their edges while scrolling; keyboard-operable zoom
controls and a repository-overview button are available in the interface.

When unresolved imports account for at least five percent of imports, the map
shows a persistent partial-coverage notice with the resolved percentage.
