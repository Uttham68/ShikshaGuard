import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
    FileSearch,
    Activity,
    BrainCircuit,
    XCircle,
    AlertTriangle,
    CheckCircle2,
    Sliders,
    ChevronRight,
    Trash2,
    ShieldAlert,
    Search,
    ClipboardList,
    Coins,
} from 'lucide-react';
import api from '../api';
import {
    PageHeader,
    KpiCard,
    StatusBanner,
    EmptyState,
    SkeletonKpiGrid,
    SkeletonTable,
    ConfirmDialog,
} from '../components/UiPrimitives';

const SEVERITY_META = {
    critical: { label: 'Critical', cls: 'severity-critical' },
    warning: { label: 'Warning', cls: 'severity-warning' },
    supporting: { label: 'Supporting', cls: 'severity-supporting' },
    info: { label: 'Info', cls: 'severity-info' },
};

const STATUS_TABS = ['all', 'Accept', 'Flag', 'Reject', 'Pending'];

const ProposalsList = () => {
    const userRole = localStorage.getItem('role');
    const [proposals, setProposals] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');

    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleteState, setDeleteState] = useState({ id: null, error: null, success: null });

    const [modal, setModal] = useState({
        isOpen: false,
        loading: false,
        data: null,
        error: null,
        currentId: null,
        simulation: { rooms: 0, teachers: 0, delta: null, loading: false, error: null },
    });

    const simTimerRef = useRef(null);
    const simSeqRef = useRef(0);

    const fetchProposals = useCallback(async () => {
        try {
            if (userRole === 'admin') {
                const response = await api.get('/proposals', { params: { page: 1, page_size: 100 } });
                const normalized = (response.data.proposals || []).map((p) => ({
                    ...p,
                    proposal_id: p.proposal_id ?? p.id,
                }));
                setProposals(normalized);
            } else {
                const response = await api.get('/my-proposals');
                setProposals(response.data.proposals || []);
            }
            setError(null);
        } catch (err) {
            setError(err.response?.data?.detail || 'Failed to fetch proposals.');
        } finally {
            setLoading(false);
        }
    }, [userRole]);

    useEffect(() => {
        fetchProposals();
        return () => {
            if (simTimerRef.current) clearTimeout(simTimerRef.current);
        };
    }, [fetchProposals]);

    const handleValidate = async (proposal_id) => {
        setModal({
            isOpen: true,
            loading: true,
            data: null,
            error: null,
            currentId: proposal_id,
            simulation: { rooms: 0, teachers: 0, delta: null, loading: false, error: null },
        });
        try {
            const response = await api.post('/proposal/validate-by-id', { proposal_id });
            setModal((prev) => ({ ...prev, loading: false, data: response.data }));
            fetchProposals();
        } catch (err) {
            setModal((prev) => ({
                ...prev,
                loading: false,
                error: err.response?.data?.detail || 'AI Validation failed.',
            }));
        }
    };

    const confirmDelete = async () => {
        if (!deleteTarget) return;
        const target = deleteTarget;
        setDeleteState({ id: target.proposal_id, error: null, success: null });
        try {
            await api.delete(`/proposal/${target.proposal_id}`);
            setProposals((prev) => prev.filter((p) => p.proposal_id !== target.proposal_id));
            setDeleteState({
                id: null,
                error: null,
                success: `Proposal #${target.proposal_id} for ${target.school_name} deleted.`,
            });
            setDeleteTarget(null);
        } catch (err) {
            setDeleteState({
                id: null,
                error: err.response?.data?.detail || 'Failed to delete proposal.',
                success: null,
            });
            setDeleteTarget(null);
        }
    };

    const runSimulation = (rooms, teachers) => {
        if (!modal.data || !modal.currentId) return;
        const proposal = proposals.find((p) => p.proposal_id === modal.currentId);
        if (!proposal) return;

        setModal((prev) => ({
            ...prev,
            simulation: { ...prev.simulation, loading: true, error: null, rooms, teachers },
        }));

        if (simTimerRef.current) clearTimeout(simTimerRef.current);
        const seq = ++simSeqRef.current;

        simTimerRef.current = setTimeout(async () => {
            try {
                const params = {
                    school_pseudocode: proposal.school_pseudocode,
                    classrooms_to_add: rooms,
                    teachers_to_add: teachers,
                    intervention_type: proposal.intervention_type,
                };
                if (proposal.intervention_type === 'Digital') {
                    params.devices_to_add = rooms * 10;
                }
                const response = await api.post('/planning/simulate', null, { params });
                if (seq !== simSeqRef.current) return;
                setModal((prev) => ({
                    ...prev,
                    simulation: { ...prev.simulation, loading: false, delta: response.data, error: null },
                }));
            } catch (err) {
                if (seq !== simSeqRef.current) return;
                setModal((prev) => ({
                    ...prev,
                    simulation: {
                        ...prev.simulation,
                        loading: false,
                        error: err.response?.data?.detail || 'Simulation failed.',
                    },
                }));
            }
        }, 300);
    };

    const selectedProposal = proposals.find((p) => p.proposal_id === modal.currentId);
    const verdict = modal.data?.verdict;
    const verdictTone = verdict === 'Accept' ? 'success' : verdict === 'Flag' ? 'warning' : 'danger';
    const predictedRisk = modal.simulation.delta?.after?.risk_score ?? modal.data?.risk_score;

    const closeValidation = () => {
        if (simTimerRef.current) clearTimeout(simTimerRef.current);
        setModal((prev) => ({ ...prev, isOpen: false }));
    };

    if (modal.isOpen) {
        const violations = modal.data?.violations || [];
        const baselineRisk = typeof modal.data?.risk_score === 'number' ? modal.data.risk_score : null;
        const riskDelta =
            typeof baselineRisk === 'number' && typeof predictedRisk === 'number'
                ? predictedRisk - baselineRisk
                : null;

        return (
            <div className="validation-page animate-fade-in">
                <div className="validation-toolbar">
                    <button type="button" className="btn" onClick={closeValidation}>
                        <ChevronRight className="back-chevron" size={16} />
                        Back to Proposals
                    </button>
                    <div className="validation-toolbar-copy">
                        <span>AI Validation Workspace</span>
                        <strong className="tabular">
                            {selectedProposal ? `Proposal #${selectedProposal.proposal_id}` : 'Proposal review'}
                        </strong>
                    </div>
                </div>

                <section className="validation-workspace" aria-labelledby="validation-title">
                    <header className="validation-header">
                        <div className="validation-title-row">
                            <div className="validation-icon">
                                <BrainCircuit size={20} />
                            </div>
                            <div>
                                <h2 id="validation-title">Validation Audit</h2>
                                <p className="tabular">
                                    {selectedProposal
                                        ? `${selectedProposal.school_name} • UDISE ${selectedProposal.school_pseudocode}`
                                        : 'AI proposal underwriting audit'}
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            className="icon-button"
                            onClick={closeValidation}
                            aria-label="Close validation audit"
                        >
                            <XCircle size={18} />
                        </button>
                    </header>

                    {selectedProposal && (
                        <div className="proposal-context tabular">
                            <div>
                                <span>Proposal ID</span>
                                <strong>#{selectedProposal.proposal_id}</strong>
                            </div>
                            <div>
                                <span>Category</span>
                                <strong>{selectedProposal.intervention_type}</strong>
                            </div>
                            <div>
                                <span>Fiscal Ask</span>
                                <strong>₹{selectedProposal.funding_requested?.toLocaleString() ?? '0'}</strong>
                            </div>
                        </div>
                    )}

                    {modal.loading ? (
                        <div className="validation-loading">
                            <Activity className="animate-spin" size={30} color="var(--accent-cyan)" />
                            <h3>Running AI Validation Model</h3>
                            <p>Evaluating Samagra Shiksha SoR norms, RTE compliance checks, and UDISE+ school vectors.</p>
                        </div>
                    ) : modal.error ? (
                        <div className="validation-error">
                            <AlertTriangle size={20} />
                            <span>{modal.error}</span>
                        </div>
                    ) : (
                        modal.data && (
                            <div className="validation-body">
                                <div className="validation-analysis">
                                    <div className={`verdict-banner ${verdictTone}`}>
                                        <div>
                                            <span className="eyebrow">Model Verdict</span>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', marginTop: '0.2rem' }}>
                                                <strong>{modal.data.verdict}</strong>
                                                {modal.data.risk_level && (
                                                    <span
                                                        className={`badge ${
                                                            modal.data.risk_level === 'High'
                                                                ? 'badge-danger'
                                                                : modal.data.risk_level === 'Medium'
                                                                  ? 'badge-warning'
                                                                  : 'badge-success'
                                                        }`}
                                                    >
                                                        {modal.data.risk_level} Risk
                                                    </span>
                                                )}
                                                {modal.data.is_anomaly && (
                                                    <span className="badge badge-warning">
                                                        <ShieldAlert size={12} /> Anomaly Detected
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        {modal.data.verdict === 'Accept' ? (
                                            <CheckCircle2 size={26} />
                                        ) : (
                                            <AlertTriangle size={26} />
                                        )}
                                    </div>

                                    <div className="validation-metrics">
                                        <div className="metric-tile">
                                            <span>Confidence</span>
                                            <strong className="tabular">
                                                {typeof modal.data.confidence === 'number'
                                                    ? `${(modal.data.confidence * 100).toFixed(1)}%`
                                                    : '--'}
                                            </strong>
                                            {typeof modal.data.confidence === 'number' && (
                                                <div className="progress-track" style={{ marginTop: '0.65rem' }}>
                                                    <div
                                                        className="progress-fill"
                                                        style={{
                                                            width: `${Math.min(100, Math.max(0, modal.data.confidence * 100))}%`,
                                                            background: 'var(--accent-primary)',
                                                        }}
                                                    />
                                                </div>
                                            )}
                                        </div>

                                        <div className="metric-tile">
                                            <span>Risk Score</span>
                                            <strong className="tabular">
                                                {typeof modal.data.risk_score === 'number' ? modal.data.risk_score.toFixed(1) : '--'}
                                            </strong>
                                            {typeof modal.data.risk_score === 'number' && (
                                                <div className="progress-track" style={{ marginTop: '0.65rem' }}>
                                                    <div
                                                        className="progress-fill"
                                                        style={{
                                                            width: `${Math.min(100, Math.max(0, modal.data.risk_score))}%`,
                                                            background:
                                                                modal.data.risk_score >= 70
                                                                    ? 'var(--status-rejected)'
                                                                    : modal.data.risk_score >= 35
                                                                      ? 'var(--status-flagged)'
                                                                      : 'var(--status-approved)',
                                                        }}
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <div className="reasoning-card">
                                        <span className="eyebrow">Reasoning Summary</span>
                                        <p>{modal.data.ai_explanation || 'No reasoning summary was returned for this validation.'}</p>
                                    </div>

                                    {violations.length > 0 && (
                                        <div className="reasoning-card">
                                            <span className="eyebrow">Rule Engine Checks ({violations.length})</span>
                                            <div className="rule-check-list">
                                                {violations.map((v, idx) => {
                                                    const st = SEVERITY_META[v.severity] || SEVERITY_META.info;
                                                    return (
                                                        <div key={`${v.code}-${idx}`} className={`rule-check-item ${st.cls}`}>
                                                            <div className="rule-check-meta tabular">
                                                                <span>{st.label}</span>
                                                                <span>•</span>
                                                                <span>{v.code}</span>
                                                            </div>
                                                            <div style={{ color: 'var(--text-primary)' }}>{v.message}</div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <aside className="simulation-panel">
                                    <div className="section-heading">
                                        <Sliders size={18} color="var(--accent-amber)" />
                                        <h3>Impact Simulator</h3>
                                    </div>

                                    <div className="slider-group">
                                        <div className="slider-label">
                                            <span>
                                                {selectedProposal?.intervention_type === 'Sanitation'
                                                    ? 'Add Sanitation Units'
                                                    : 'Add Classrooms'}
                                            </span>
                                            <strong className="tabular">+{modal.simulation.rooms}</strong>
                                        </div>
                                        <input
                                            type="range"
                                            min="0"
                                            max="10"
                                            step="1"
                                            value={modal.simulation.rooms}
                                            onChange={(e) =>
                                                runSimulation(parseInt(e.target.value, 10), modal.simulation.teachers)
                                            }
                                        />
                                    </div>

                                    <div className="slider-group">
                                        <div className="slider-label">
                                            <span>Add Staff</span>
                                            <strong className="tabular">+{modal.simulation.teachers}</strong>
                                        </div>
                                        <input
                                            type="range"
                                            min="0"
                                            max="10"
                                            step="1"
                                            value={modal.simulation.teachers}
                                            onChange={(e) =>
                                                runSimulation(modal.simulation.rooms, parseInt(e.target.value, 10))
                                            }
                                        />
                                    </div>

                                    <div className="risk-preview">
                                        <span>Predicted Risk Score</span>
                                        {modal.simulation.loading ? (
                                            <Activity className="animate-spin" size={26} color="var(--status-flagged)" />
                                        ) : (
                                            <strong className="tabular">
                                                {typeof predictedRisk === 'number' ? predictedRisk.toFixed(1) : '--'}
                                            </strong>
                                        )}
                                        {riskDelta !== null && Math.abs(riskDelta) >= 0.05 && !modal.simulation.loading && (
                                            <span
                                                className={`badge ${riskDelta < 0 ? 'badge-success' : 'badge-warning'} tabular`}
                                            >
                                                {riskDelta > 0 ? `+${riskDelta.toFixed(1)}` : riskDelta.toFixed(1)} pts vs baseline
                                            </span>
                                        )}
                                        {modal.simulation.error ? (
                                            <p style={{ color: 'var(--status-rejected)' }}>{modal.simulation.error}</p>
                                        ) : (
                                            <p>
                                                {modal.simulation.delta?.impact?.recommendation ||
                                                    'Move the sliders to preview how added resources reduce local risk.'}
                                            </p>
                                        )}
                                    </div>
                                </aside>
                            </div>
                        )
                    )}
                </section>
            </div>
        );
    }

    const renderStatusBadge = (statusVal) => {
        const s = statusVal || 'Pending';
        const cls =
            s === 'Accept'
                ? 'badge-success'
                : s === 'Flag'
                  ? 'badge-warning'
                  : s === 'Reject'
                    ? 'badge-danger'
                    : 'badge-neutral';
        return <span className={`badge ${cls}`}>{s}</span>;
    };

    const getEffectiveStatus = (p) => p.verdict || p.status || 'Pending';

    const statusCounts = {
        all: proposals.length,
        Accept: proposals.filter((p) => getEffectiveStatus(p) === 'Accept').length,
        Flag: proposals.filter((p) => getEffectiveStatus(p) === 'Flag').length,
        Reject: proposals.filter((p) => getEffectiveStatus(p) === 'Reject').length,
        Pending: proposals.filter((p) => !['Accept', 'Flag', 'Reject'].includes(getEffectiveStatus(p))).length,
    };

    const normalizedSearch = searchQuery.trim().toLowerCase();
    const filteredProposals = proposals.filter((p) => {
        const effStatus = getEffectiveStatus(p);
        const matchesTab =
            statusFilter === 'all'
                ? true
                : statusFilter === 'Pending'
                  ? !['Accept', 'Flag', 'Reject'].includes(effStatus)
                  : effStatus === statusFilter;

        if (!matchesTab) return false;
        if (!normalizedSearch) return true;

        return (
            String(p.proposal_id || '').toLowerCase().includes(normalizedSearch) ||
            String(p.school_name || '').toLowerCase().includes(normalizedSearch) ||
            String(p.school_pseudocode || '').toLowerCase().includes(normalizedSearch) ||
            String(p.intervention_type || '').toLowerCase().includes(normalizedSearch)
        );
    });

    const totalAsk = proposals.reduce((sum, p) => sum + (Number(p.funding_requested) || 0), 0);

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow={userRole === 'admin' ? 'Underwriting Queue' : 'Submitted Requests'}
                title="Proposals"
                subtitle="Review, filter, and run AI compliance validation audits on infrastructural grant requests."
            />

            {deleteState.error && (
                <StatusBanner
                    type="error"
                    message={deleteState.error}
                    onDismiss={() => setDeleteState((prev) => ({ ...prev, error: null }))}
                />
            )}
            {deleteState.success && (
                <StatusBanner
                    type="success"
                    message={deleteState.success}
                    onDismiss={() => setDeleteState((prev) => ({ ...prev, success: null }))}
                />
            )}

            {loading ? (
                <>
                    <SkeletonKpiGrid count={4} />
                    <SkeletonTable rows={6} cols={6} />
                </>
            ) : error ? (
                <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />
            ) : (
                <>
                    <div className="kpi-grid kpi-grid-4">
                        <KpiCard
                            label="Total Proposals"
                            value={proposals.length.toLocaleString()}
                            icon={<ClipboardList size={16} />}
                            meta="Active records"
                        />
                        <KpiCard
                            label="Approved"
                            value={statusCounts.Accept.toLocaleString()}
                            tone="success"
                            icon={<CheckCircle2 size={16} />}
                            meta="Cleared AI underwriting"
                        />
                        <KpiCard
                            label="Flagged / Rejected"
                            value={(statusCounts.Flag + statusCounts.Reject).toLocaleString()}
                            tone="warning"
                            icon={<AlertTriangle size={16} />}
                            meta={`${statusCounts.Flag} Flag • ${statusCounts.Reject} Reject`}
                        />
                        <KpiCard
                            label="Cumulative Ask"
                            value={`₹${totalAsk.toLocaleString()}`}
                            icon={<Coins size={16} />}
                            meta="Combined grant value"
                        />
                    </div>

                    <div className="filter-bar">
                        <div className="search-input-wrap">
                            <Search className="search-input-icon" size={16} />
                            <input
                                type="text"
                                className="input-field search-input-field"
                                placeholder="Filter by ID, school name, UDISE code, or category..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                aria-label="Filter proposals"
                            />
                        </div>

                        <div className="segmented-tabs" role="tablist" aria-label="Filter proposals by verdict">
                            {STATUS_TABS.map((tab) => (
                                <button
                                    key={tab}
                                    type="button"
                                    role="tab"
                                    aria-selected={statusFilter === tab}
                                    className={`segmented-tab ${statusFilter === tab ? 'active' : ''}`}
                                    onClick={() => setStatusFilter(tab)}
                                >
                                    <span>{tab === 'all' ? 'All' : tab}</span>
                                    <span className="segmented-count tabular">{statusCounts[tab] ?? 0}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    {filteredProposals.length === 0 ? (
                        <EmptyState
                            icon={<FileSearch size={24} />}
                            title={proposals.length === 0 ? 'No Proposals Found' : 'No Matching Proposals'}
                            description={
                                proposals.length === 0
                                    ? 'New submissions will appear here once processed by the governance portal.'
                                    : 'Adjust your search query or verdict filter to inspect other proposals.'
                            }
                            action={
                                proposals.length > 0 && (
                                    <button
                                        type="button"
                                        className="btn"
                                        onClick={() => {
                                            setSearchQuery('');
                                            setStatusFilter('all');
                                        }}
                                    >
                                        Clear Filters
                                    </button>
                                )
                            }
                        />
                    ) : (
                        <div className="data-table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>ID</th>
                                        <th>Institution</th>
                                        <th>Category</th>
                                        <th>Status</th>
                                        <th>Fiscal Ask</th>
                                        <th>AI Risk</th>
                                        <th>Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredProposals.map((p) => {
                                        const score = typeof p.risk_score === 'number' ? p.risk_score : null;
                                        const barColor =
                                            (score ?? 0) >= 70
                                                ? 'var(--status-rejected)'
                                                : (score ?? 0) >= 35
                                                  ? 'var(--status-flagged)'
                                                  : 'var(--accent-primary)';
                                        return (
                                            <tr key={p.proposal_id}>
                                                <td className="tabular" style={{ fontWeight: 700, color: 'var(--text-muted)' }}>
                                                    #{p.proposal_id}
                                                </td>
                                                <td>
                                                    <div className="school-identity">
                                                        <span className="school-identity-name">{p.school_name}</span>
                                                        <span className="school-identity-code">UDISE {p.school_pseudocode}</span>
                                                    </div>
                                                </td>
                                                <td>
                                                    <span className="badge badge-neutral">{p.intervention_type}</span>
                                                </td>
                                                <td>{renderStatusBadge(p.verdict || p.status)}</td>
                                                <td className="tabular" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                                                    ₹{p.funding_requested?.toLocaleString() ?? '0'}
                                                </td>
                                                <td>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: '110px' }}>
                                                        <div className="progress-track" style={{ flex: 1 }}>
                                                            <div
                                                                className="progress-fill"
                                                                style={{
                                                                    width: `${Math.min(100, Math.max(0, score ?? 0))}%`,
                                                                    background: barColor,
                                                                }}
                                                            />
                                                        </div>
                                                        <span className="tabular" style={{ fontWeight: 700, fontSize: '0.82rem', minWidth: '34px' }}>
                                                            {score !== null ? score.toFixed(1) : '-'}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td>
                                                    <div className="proposal-actions">
                                                        <button
                                                            type="button"
                                                            className="btn btn-primary btn-sm"
                                                            onClick={() => handleValidate(p.proposal_id)}
                                                        >
                                                            <BrainCircuit size={14} /> Validate
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="btn btn-danger btn-sm"
                                                            onClick={() => setDeleteTarget(p)}
                                                            disabled={deleteState.id === p.proposal_id}
                                                        >
                                                            <Trash2 size={14} />
                                                            {deleteState.id === p.proposal_id ? 'Deleting...' : 'Delete'}
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}

            <ConfirmDialog
                open={Boolean(deleteTarget)}
                title={`Delete Proposal #${deleteTarget?.proposal_id ?? ''}?`}
                description={
                    deleteTarget
                        ? `This permanently removes proposal #${deleteTarget.proposal_id} for ${deleteTarget.school_name} (${deleteTarget.school_pseudocode}) and its stored validation audit. This action cannot be undone.`
                        : ''
                }
                confirmLabel="Delete Proposal"
                tone="danger"
                loading={Boolean(deleteTarget && deleteState.id === deleteTarget.proposal_id)}
                onConfirm={confirmDelete}
                onCancel={() => setDeleteTarget(null)}
            />
        </div>
    );
};

export default ProposalsList;
