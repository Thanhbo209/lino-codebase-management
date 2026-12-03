# Repository canvas preview

The authenticated route `/dashboard/preview` renders the checked-in
`data/h3-repository-analysis.json` file produced by the standalone parser. The
JSON is kept in the parser's versioned output shape; the canvas derives folder
groups, labels, display metrics, and edge endpoints at runtime.

The preview source is the H3 repository, parsed locally with the fallback
adapter. The captured output contains 205 files in 17 folders, 580 deduplicated
dependency edges, and no skipped files.

Folder folding begins at a threshold of two files. Each threshold pass starts
from the parser's original folder/file assignments, processes directory depths
from deepest to shallowest, and merges undersized groups into their parent. The
threshold increases only while the result exceeds 24 nodes. The first fitting
threshold produces 15 nodes for this dataset, or about one node per 14 files;
each node contains multiple files.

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
file relationships or folder file-type counts when selected. File paths in the
pane select the corresponding file on the map. The Explanation tab is an
intentional empty state; changing selection does not reset the active tab.
Framework and route values are reported as undetected when absent from the
parser output rather than inferred from file paths.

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
