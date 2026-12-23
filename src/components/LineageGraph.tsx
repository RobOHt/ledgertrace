import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  GitBranch,
  Link2,
  ShieldAlert,
} from 'lucide-react';
import type { LedgerPack, LineageNode, VerificationResult } from '../engine/types';
import { formatUsd } from '../engine/verifier';

interface LineageGraphProps {
  pack: LedgerPack;
  result: VerificationResult;
  selectedNodeId: LineageNode['id'];
  selectedCellRef: string | null;
  onSelectNode: (nodeId: LineageNode['id'], cellRef?: string | null) => void;
}

interface EdgePath {
  key: string;
  from: LineageNode['id'];
  to: LineageNode['id'];
  d: string;
  active: boolean;
  tone: 'cobalt' | 'verified' | 'alert' | 'warn' | 'muted';
}

const COLUMNS: Array<{
  layer: LineageNode['layer'];
  title: string;
  subtitle: string;
  centered?: boolean;
}> = [
  { layer: 'source', title: '1 · Canonical Sources', subtitle: 'Read-only origin' },
  { layer: 'warehouse', title: '2 · Finance Warehouse', subtitle: 'GL tie-out', centered: true },
  { layer: 'workbook', title: '3 · Mgmt Accounts', subtitle: 'Live formula DAG', centered: true },
  { layer: 'deliverable', title: '4 · Deliverables', subtitle: 'Bound citations' },
];

function computeConnectedSet(
  nodes: LineageNode[],
  startId: LineageNode['id']
): { upstream: Set<string>; downstream: Set<string>; all: Set<string> } {
  const byId = new Map<string, LineageNode>(nodes.map((n) => [n.id, n]));
  const upstream = new Set<string>();
  const downstream = new Set<string>();

  const upQueue = [...(byId.get(startId)?.upstream_ids ?? [])];
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    if (upstream.has(cur)) continue;
    upstream.add(cur);
    for (const parent of byId.get(cur)?.upstream_ids ?? []) {
      if (!upstream.has(parent)) upQueue.push(parent);
    }
  }

  const downQueue = [...(byId.get(startId)?.downstream_ids ?? [])];
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    if (downstream.has(cur)) continue;
    downstream.add(cur);
    for (const child of byId.get(cur)?.downstream_ids ?? []) {
      if (!downstream.has(child)) downQueue.push(child);
    }
  }

  const all = new Set<string>([startId, ...upstream, ...downstream]);
  return { upstream, downstream, all };
}

function statusBadge(status: LineageNode['status']) {
  if (status === 'verified') {
    return (
      <span className="badge badge-verified">
        <CheckCircle2 size={11} /> Verified
      </span>
    );
  }
  if (status === 'flagged') {
    return (
      <span className="badge badge-alert">
        <ShieldAlert size={11} /> Flagged
      </span>
    );
  }
  return (
    <span className="badge badge-warn">
      <AlertTriangle size={11} /> Stale
    </span>
  );
}

export const LineageGraph: React.FC<LineageGraphProps> = ({
  pack,
  result,
  selectedNodeId,
  selectedCellRef,
  onSelectNode,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Partial<Record<LineageNode['id'], HTMLDivElement | null>>>({});
  const [edges, setEdges] = useState<EdgePath[]>([]);

  const nodesById = useMemo(
    () => new Map(result.lineage_nodes.map((n) => [n.id, n])),
    [result.lineage_nodes]
  );

  const connected = useMemo(
    () => computeConnectedSet(result.lineage_nodes, selectedNodeId),
    [result.lineage_nodes, selectedNodeId]
  );

  const selectedNode = nodesById.get(selectedNodeId) ?? result.lineage_nodes[0];
  const selectedCell = useMemo(() => {
    if (!selectedNode) return null;
    if (selectedCellRef) {
      return selectedNode.cells.find((c) => c.ref === selectedCellRef) ?? selectedNode.cells[0] ?? null;
    }
    return selectedNode.cells.find((c) => c.stale) ?? selectedNode.cells[0] ?? null;
  }, [selectedNode, selectedCellRef]);

  useLayoutEffect(() => {
    const measure = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const stageRect = stage.getBoundingClientRect();
      const computed: EdgePath[] = [];

      for (const node of result.lineage_nodes) {
        const fromEl = nodeRefs.current[node.id];
        if (!fromEl) continue;
        const fromRect = fromEl.getBoundingClientRect();
        const x1 = fromRect.right - stageRect.left;
        const y1 = fromRect.top + fromRect.height / 2 - stageRect.top;

        for (const targetId of node.downstream_ids) {
          const toId = targetId as LineageNode['id'];
          const toEl = nodeRefs.current[toId];
          const toNode = nodesById.get(toId);
          if (!toEl || !toNode) continue;
          const toRect = toEl.getBoundingClientRect();
          const x2 = toRect.left - stageRect.left;
          const y2 = toRect.top + toRect.height / 2 - stageRect.top;

          const dx = Math.max(24, (x2 - x1) * 0.52);
          const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

          const isEdgeActive =
            connected.all.has(node.id) &&
            connected.all.has(toId) &&
            (node.id === selectedNodeId ||
              toId === selectedNodeId ||
              (connected.upstream.has(node.id) && connected.upstream.has(toId)) ||
              (connected.downstream.has(node.id) && connected.downstream.has(toId)));

          let tone: EdgePath['tone'] = 'muted';
          if (isEdgeActive) {
            if (node.status === 'flagged' || toNode.status === 'flagged') tone = 'alert';
            else if (node.status === 'stale' || toNode.status === 'stale') tone = 'warn';
            else tone = 'verified';
          }

          computed.push({
            key: `${node.id}->${toId}`,
            from: node.id,
            to: toId,
            d,
            active: isEdgeActive,
            tone,
          });
        }
      }
      setEdges(computed);
    };

    measure();
    const ro = new ResizeObserver(measure);
    if (stageRef.current) ro.observe(stageRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [result.lineage_nodes, nodesById, connected, selectedNodeId]);

  const settlementsByInvoice = useMemo(() => {
    const map = new Map<string, (typeof pack.settlements)[number]>();
    for (const s of pack.settlements) {
      map.set(s.invoice_id, s);
    }
    return map;
  }, [pack.settlements]);

  const tracedInvoices = useMemo(() => {
    const ids = new Set<string>(
      selectedCell?.traced_invoice_ids ??
        selectedNode?.cells.flatMap((c) => c.traced_invoice_ids) ??
        []
    );
    const matched = result.invoice_lines.filter((line) => ids.has(line.invoice_id));
    return matched.length > 0 ? matched : result.invoice_lines;
  }, [selectedCell, selectedNode, result.invoice_lines]);

  const chainOrdered = useMemo(() => {
    const order: LineageNode['id'][] = ['qb', 'hs', 'fx', 'wh', 'ma', 'fc', 'bp', 'em', 'sl'];
    return order
      .filter((id) => connected.all.has(id))
      .map((id) => nodesById.get(id))
      .filter((n): n is LineageNode => Boolean(n));
  }, [connected.all, nodesById]);

  const strokeColor = (tone: EdgePath['tone']) => {
    switch (tone) {
      case 'alert':
        return '#A43655';
      case 'warn':
        return '#A86B1F';
      case 'verified':
        return '#2B6A55';
      case 'cobalt':
        return '#3A47E0';
      default:
        return 'rgba(31, 17, 22, 0.16)';
    }
  };

  return (
    <section className="card" id="lineage-dag-section" data-testid="lineage-graph">
      <div className="card-header">
        <div className="card-title-group">
          <span className="eyebrow">Deterministic Number Lineage DAG</span>
          <h2 className="card-title">
            Click any cell or artifact to trace upstream to source invoices &amp; bank wires
          </h2>
        </div>
        <div className="lineage-legend">
          <span>
            <span className="legend-dot" style={{ background: 'var(--status-verified)' }} />
            Verified
          </span>
          <span>
            <span className="legend-dot" style={{ background: 'var(--status-alert)' }} />
            Flagged Source
          </span>
          <span>
            <span className="legend-dot" style={{ background: 'var(--status-warn)' }} />
            Stale Formula / Copy
          </span>
        </div>
      </div>

      <div className="lineage-stage" ref={stageRef}>
        <svg className="lineage-svg" aria-hidden="true">
          <defs>
            <marker id="arrow-muted" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M 0 1 L 7 4 L 0 7 z" fill="rgba(31,17,22,0.22)" />
            </marker>
            <marker id="arrow-verified" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5.5" markerHeight="5.5" orient="auto">
              <path d="M 0 1 L 7 4 L 0 7 z" fill="#2B6A55" />
            </marker>
            <marker id="arrow-alert" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5.5" markerHeight="5.5" orient="auto">
              <path d="M 0 1 L 7 4 L 0 7 z" fill="#A43655" />
            </marker>
            <marker id="arrow-warn" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5.5" markerHeight="5.5" orient="auto">
              <path d="M 0 1 L 7 4 L 0 7 z" fill="#A86B1F" />
            </marker>
          </defs>
          {edges.map((edge) => (
            <path
              key={edge.key}
              d={edge.d}
              fill="none"
              stroke={strokeColor(edge.tone)}
              strokeWidth={edge.active ? 2.1 : 1.25}
              strokeDasharray={edge.tone === 'warn' || edge.tone === 'alert' ? '5 3' : undefined}
              markerEnd={
                edge.active
                  ? `url(#arrow-${edge.tone === 'cobalt' ? 'verified' : edge.tone})`
                  : 'url(#arrow-muted)'
              }
            />
          ))}
        </svg>

        <div className="lineage-columns">
          {COLUMNS.map((col) => {
            const colNodes = result.lineage_nodes.filter((n) => n.layer === col.layer);
            return (
              <div className="lineage-col" key={col.layer}>
                <div className="lineage-col-header">
                  <span className="eyebrow">{col.title}</span>
                  <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>{col.subtitle}</span>
                </div>
                <div className={`lineage-col-stack ${col.centered ? 'is-centered' : ''}`}>
                  {colNodes.map((node) => {
                    const isSelected = node.id === selectedNodeId;
                    const isTraced = connected.all.has(node.id);
                    const isDimmed = !isTraced;

                    return (
                      <div
                        key={node.id}
                        ref={(el) => {
                          nodeRefs.current[node.id] = el;
                        }}
                        role="button"
                        tabIndex={0}
                        data-testid={`lineage-node-${node.id}`}
                        className={[
                          'dag-node',
                          `status-${node.status}`,
                          isSelected ? 'is-selected' : '',
                          isTraced && !isSelected ? 'is-traced' : '',
                          isDimmed ? 'is-dimmed' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => onSelectNode(node.id, null)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectNode(node.id, null);
                          }
                        }}
                      >
                        <div className="dag-node-top">
                          <div style={{ minWidth: 0 }}>
                            <div className="dag-node-title">{node.title}</div>
                            <div className="dag-node-sub">{node.subtitle}</div>
                          </div>
                          {statusBadge(node.status)}
                        </div>

                        <div className="dag-node-figure-row">
                          <span className="dag-node-figure">{node.primary_value}</span>
                          <span style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                            {node.cells.length} {node.cells.length === 1 ? 'ref' : 'refs'}
                          </span>
                        </div>
                        <div className="dag-node-rule" title={node.formula_or_rule}>
                          {node.formula_or_rule}
                        </div>

                        <div className="dag-cells">
                          {node.cells.map((cell) => {
                            const isCellActive = isSelected && selectedCell?.ref === cell.ref;
                            const hasExpectedDiff =
                              cell.stale &&
                              cell.expected_value !== undefined &&
                              cell.expected_value !== cell.value;

                            return (
                              <button
                                key={cell.ref}
                                type="button"
                                data-testid={`lineage-cell-${node.id}-${cell.ref}`}
                                className={[
                                  'dag-cell-btn',
                                  isCellActive ? 'is-active' : '',
                                  cell.stale ? 'is-stale' : '',
                                ]
                                  .filter(Boolean)
                                  .join(' ')}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectNode(node.id, cell.ref);
                                }}
                              >
                                <span className="dag-cell-left">
                                  <span className="dag-cell-ref">{cell.ref}</span>
                                  <span className="dag-cell-label" title={cell.label}>
                                    {cell.label}
                                  </span>
                                </span>
                                <span className="dag-cell-val">
                                  {hasExpectedDiff ? (
                                    <>
                                      <span className="val-stale-strike">{cell.value}</span>
                                      <ArrowRight size={10} style={{ color: 'var(--ink-tertiary)' }} />
                                      <span className="val-live-target">{cell.expected_value}</span>
                                    </>
                                  ) : (
                                    <span>{cell.value}</span>
                                  )}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Trace Inspector Drawer/Bar */}
      <div className="trace-inspector" data-testid="trace-inspector">
        <div className="trace-inspector-head">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <GitBranch size={12} /> Trace Inspector
              </span>
              <span className="badge badge-cobalt mono">
                {selectedNode.title}
                {selectedCell ? ` ! ${selectedCell.ref}` : ''}
              </span>
              {selectedCell?.stale ? (
                <span className="badge badge-warn">Drifted / Flagged Lineage</span>
              ) : (
                <span className="badge badge-verified">Deterministic Citation Verified</span>
              )}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 4 }}>
              {selectedCell
                ? `${selectedCell.label} — tracing ${tracedInvoices.length} underlying source invoice(s) across ${chainOrdered.length} connected DAG nodes.`
                : selectedNode.subtitle}
            </div>
          </div>

          <div className="trace-chain-pills">
            {chainOrdered.map((n, idx) => (
              <React.Fragment key={n.id}>
                <button
                  type="button"
                  className={`chain-chip ${n.id === selectedNodeId ? 'is-current' : ''}`}
                  onClick={() => onSelectNode(n.id, null)}
                >
                  {n.id.toUpperCase()}
                </button>
                {idx < chainOrdered.length - 1 && (
                  <ArrowRight size={11} style={{ color: 'var(--ink-tertiary)' }} />
                )}
              </React.Fragment>
            ))}
          </div>
        </div>

        <div className="trace-formula-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <FileSpreadsheet size={14} style={{ color: 'var(--accent-cobalt)' }} />
            <span style={{ fontWeight: 600 }}>Formula / Rule:</span>
            <code className="mono" style={{ color: 'var(--accent-cobalt)' }}>
              {selectedCell ? selectedCell.formula : selectedNode.formula_or_rule}
            </code>
          </div>
          {selectedCell && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--ink-tertiary)' }}>Displayed:</span>
              <span className="mono" style={{ fontWeight: 700 }}>
                {selectedCell.value}
              </span>
              {selectedCell.expected_value && selectedCell.expected_value !== selectedCell.value && (
                <>
                  <ArrowRight size={12} style={{ color: 'var(--status-warn)' }} />
                  <span style={{ color: 'var(--ink-tertiary)' }}>Live Computed:</span>
                  <span className="mono" style={{ fontWeight: 700, color: 'var(--status-verified)' }}>
                    {selectedCell.expected_value}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="table-wrap">
          <table className="ledger-table">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Invoice Date</th>
                <th>Service Window</th>
                <th>Period</th>
                <th className="num-col">Recognised USD</th>
                <th>Bank Wire Match</th>
                <th>Audit Status</th>
              </tr>
            </thead>
            <tbody>
              {tracedInvoices.slice(0, 6).map((inv) => {
                const wire = settlementsByInvoice.get(inv.invoice_id);
                const hasFlags = inv.flags.length > 0;
                return (
                  <tr key={inv.invoice_id} className={hasFlags ? 'row-flagged' : ''}>
                    <td className="mono" style={{ fontWeight: 700 }}>
                      {inv.invoice_id}
                    </td>
                    <td>{inv.customer}</td>
                    <td className="mono">{inv.invoice_date}</td>
                    <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                      {inv.service_start} → {inv.service_end}
                    </td>
                    <td>
                      <span
                        className={`badge mono ${
                          inv.included_in_period ? 'badge-neutral' : 'badge-cobalt'
                        }`}
                      >
                        {inv.booked_period}
                      </span>
                    </td>
                    <td className="num-col" style={{ fontWeight: 600 }}>
                      {formatUsd(inv.usd_cents)}
                      {inv.currency !== 'USD' && (
                        <div style={{ fontSize: 10, color: 'var(--ink-tertiary)' }}>
                          {inv.currency} @ {(inv.fx_micro_applied / 1_000_000).toFixed(4)}
                        </div>
                      )}
                    </td>
                    <td>
                      {wire ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                          <Link2 size={12} style={{ color: 'var(--status-verified)' }} />
                          <span className="mono">{wire.bank_ref}</span>
                          <span style={{ color: 'var(--ink-tertiary)' }}>({wire.settled_date})</span>
                        </span>
                      ) : (
                        <span style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                          {inv.settlement_status === 'deferred_q4'
                            ? 'Deferred to Q4'
                            : 'No Q3 wire'}
                        </span>
                      )}
                    </td>
                    <td>
                      {hasFlags ? (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {inv.flags.map((flag) => (
                            <span key={flag} className="badge badge-alert mono" style={{ fontSize: 10 }}>
                              {flag}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="badge badge-verified">
                          <Database size={10} /> Clean
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {tracedInvoices.length > 6 && (
          <div style={{ marginTop: 8, fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
            Showing top 6 of {tracedInvoices.length} traced invoices. Inspect all {pack.invoices.length} canonical records in the Canonical Sources tab.
          </div>
        )}
      </div>
    </section>
  );
};
