import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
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
    RefreshCw,
    Clock,
    PlusCircle,
    PauseCircle,
} from 'lucide-react';
import api from '../api';
import {
    PageHeader,
    KpiCard,
    StatusBanner,
    EmptyState,
    SkeletonKpiGrid,
    SkeletonTable,
    SkeletonCards,
    ConfirmDialog,
} from '../components/UiPrimitives';

const SEVERITY_META = {
    critical: { label: 'Critical', cls: 'severity-critical' },
    warning: { label: 'Warning', cls: 'severity-warning' },
    supporting: { label: 'Supporting', cls: 'severity-supporting' },
    info: { label: 'Info', cls: 'severity-info' },
};

const ADMIN_TABS = ['all', 'Validated', 'Accept', 'Hold', 'Reject', 'Pending'];
const PRINCIPAL_TABS = ['all', 'Accept', 'Hold', 'Reject', 'Pending'];

const ProposalsList = () => {
    const userRole = localStorage.getItem('role');
    const isAdmin = userRole === 'admin';

    const [proposals, setProposals] = useState([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [lastChecked, setLastChecked] = useState(null);
    const [error, setError] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [dismissedPrincipalAlert, setDismissedPrincipalAlert] = useState(false);

    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleteState, setDeleteState] = useState({ id: null, error: null, success: null });

    const [decisionState, setDecisionState] = useState({
        saving: false,
        note: '',
        banner: null,
    });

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

    const fetchProposals = useCallback(async (isManualRefresh = false) => {
        if (isManualRefresh) setRefreshing(true);
        try {
            if (isAdmin) {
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
            setLastChecked(new Date());
        } catch (err) {
            setError(err.response?.data?.detail || 'Failed to fetch proposals.');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [isAdmin]);

    useEffect(() => {
        fetchProposals(false);
        return () => {
            if (simTimerRef.current) clearTimeout(simTimerRef.current);
        };
    }, [fetchProposals]);

    const handleValidate = async (proposal_id) => {
        if (!isAdmin) return;
        const existingProposal = proposals.find((p) => p.proposal_id === proposal_id);
        setDecisionState({
            saving: false,
            note: existingProposal?.admin_note || '',
            banner: null,
        });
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
            setDecisionState({
                saving: false,
                note: response.data?.admin_note || '',
                banner: null,
            });
            setModal((prev) => ({ ...prev, loading: false, data: response.data }));
            fetchProposals(false);
        } catch (err) {
            setModal((prev) => ({
                ...prev,
                loading: false,
                error: err.response?.data?.detail || 'AI Validation failed.',
            }));
        }
    };

    const handleAdminDecision = async (decision) => {
        if (!isAdmin || !modal.currentId) return;
        setDecisionState((prev) => ({ ...prev, saving: true, banner: null }));
        try {
            const response = await api.put(`/proposal/${modal.currentId}/decision`, {
                decision,
                admin_note: decisionState.note,
            });
            const updated = response.data;
            setModal((prev) => ({
                ...prev,
                data: prev.data
                    ? {
                          ...prev.data,
                          proposal_status: updated.status,
                          admin_note: updated.admin_note,
                          decided_at: updated.decided_at,
                      }
                    : prev.data,
            }));
            setProposals((prev) =>
                prev.map((p) =>
                    p.proposal_id === modal.currentId
                        ? {
                              ...p,
                              status: updated.status,
                              admin_note: updated.admin_note,
                              decided_at: updated.decided_at,
                          }
                        : p
                )
            );
            setDecisionState((prev) => ({
                ...prev,
                saving: false,
                banner: {
                    type: decision === 'Accept' ? 'success' : decision === 'Hold' ? 'warning' : 'error',
                    message: updated.message || `Official status updated to ${decision}.`,
                },
            }));
        } catch (err) {
            setDecisionState((prev) => ({
                ...prev,
                saving: false,
                banner: {
                    type: 'error',
                    message: err.response?.data?.detail || 'Could not update proposal decision.',
                },
            }));
        }
    };

    const confirmDelete = async () => {
        if (!isAdmin || !deleteTarget) return;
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

    const renderStatusBadge = (statusVal) => {
        const s = statusVal || 'Pending';
        const cls =
            s === 'Accept'
                ? 'badge-success'
                : s === 'Hold' || s === 'Flag'
                  ? 'badge-warning'
                  : s === 'Reject'
                    ? 'badge-danger'
                    : s === 'Validated'
                      ? 'badge-info'
                      : 'badge-neutral';
        const label = s === 'Validated' ? 'Validated (Awaiting Decision)' : s;
        return <span className={`badge ${cls}`}>{label}</span>;
    };

    if (isAdmin && modal.isOpen) {
        const violations = modal.data?.violations || [];
        const baselineRisk = typeof modal.data?.risk_score === 'number' ? modal.data.risk_score : null;
        const riskDelta =
            typeof baselineRisk === 'number' && typeof predictedRisk === 'number'
                ? predictedRisk - baselineRisk
                : null;
        const officialStatus = modal.data?.proposal_status || selectedProposal?.status || 'Pending';

        return (
            <div className="validation-page animate-fade-in">
                <div className="validation-toolbar">
                    <button type="button" className="btn" onClick={closeValidation}>
                        <ChevronRight className="back-chevron" size={16} />
                        Back to Proposals
                    </button>
                    <div className="validation-toolbar-copy">
                        <span>AI Validation &amp; Decision Workspace</span>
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
                                <h2 id="validation-title">Validation Audit &amp; Decision</h2>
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
                                            <span className="eyebrow">AI Model Recommendation (Advisory)</span>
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

                                    {/* Administrator Final Decision Panel */}
                                    <div className="reasoning-card" style={{ borderColor: 'var(--accent-primary-border)' }}>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '0.85rem' }}>
                                            <span className="eyebrow" style={{ color: 'var(--accent-blue)' }}>
                                                Administrator Final Decision
                                            </span>
                                            {renderStatusBadge(officialStatus)}
                                        </div>

                                        {decisionState.banner && (
                                            <StatusBanner
                                                type={decisionState.banner.type}
                                                message={decisionState.banner.message}
                                                onDismiss={() => setDecisionState((prev) => ({ ...prev, banner: null }))}
                                            />
                                        )}

                                        <div className="input-group" style={{ marginBottom: '0.9rem' }}>
                                            <label className="input-label" htmlFor="admin-decision-note">
                                                Decision Remark / Feedback for Principal (Optional)
                                            </label>
                                            <textarea
                                                id="admin-decision-note"
                                                className="input-field"
                                                rows="2"
                                                placeholder="Add justification, conditions for Hold, or reason for Reject..."
                                                value={decisionState.note}
                                                onChange={(e) =>
                                                    setDecisionState((prev) => ({ ...prev, note: e.target.value }))
                                                }
                                            />
                                        </div>

                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem' }}>
                                            <button
                                                type="button"
                                                className="btn"
                                                disabled={decisionState.saving}
                                                onClick={() => handleAdminDecision('Accept')}
                                                style={{
                                                    flex: 1,
                                                    background:
                                                        officialStatus === 'Accept'
                                                            ? 'var(--status-approved)'
                                                            : 'var(--status-approved-bg)',
                                                    color:
                                                        officialStatus === 'Accept'
                                                            ? '#ffffff'
                                                            : 'var(--status-approved)',
                                                    borderColor: 'var(--status-approved-border)',
                                                }}
                                            >
                                                <CheckCircle2 size={15} />
                                                Accept Proposal
                                            </button>

                                            <button
                                                type="button"
                                                className="btn"
                                                disabled={decisionState.saving}
                                                onClick={() => handleAdminDecision('Hold')}
                                                style={{
                                                    flex: 1,
                                                    background:
                                                        officialStatus === 'Hold'
                                                            ? 'var(--status-flagged)'
                                                            : 'var(--status-flagged-bg)',
                                                    color:
                                                        officialStatus === 'Hold'
                                                            ? '#ffffff'
                                                            : 'var(--status-flagged)',
                                                    borderColor: 'var(--status-flagged-border)',
                                                }}
                                            >
                                                <PauseCircle size={15} />
                                                Put on Hold
                                            </button>

                                            <button
                                                type="button"
                                                className="btn btn-danger"
                                                disabled={decisionState.saving}
                                                onClick={() => handleAdminDecision('Reject')}
                                                style={{
                                                    flex: 1,
                                                    background:
                                                        officialStatus === 'Reject' ? '#e11d48' : undefined,
                                                    color:
                                                        officialStatus === 'Reject' ? '#ffffff' : undefined,
                                                }}
                                            >
                                                <XCircle size={15} />
                                                Reject Proposal
                                            </button>
                                        </div>
                                    </div>

                                    <div className="validation-metrics">
                                        <div className="metric-tile">
                                            <span>AI Confidence</span>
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
                                        <span className="eyebrow">AI Reasoning Summary</span>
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

    const getOfficialStatus = (p) => p.status || 'Pending';

    const statusCounts = {
        all: proposals.length,
        Validated: proposals.filter((p) => getOfficialStatus(p) === 'Validated').length,
        Accept: proposals.filter((p) => getOfficialStatus(p) === 'Accept').length,
        Hold: proposals.filter((p) => getOfficialStatus(p) === 'Hold').length,
        Reject: proposals.filter((p) => getOfficialStatus(p) === 'Reject').length,
        Pending: proposals.filter((p) => {
            const st = getOfficialStatus(p);
            return isAdmin ? st === 'Pending' : !['Accept', 'Hold', 'Reject'].includes(st);
        }).length,
    };

    const decidedCount = statusCounts.Accept + statusCounts.Hold + statusCounts.Reject;
    const tabs = isAdmin ? ADMIN_TABS : PRINCIPAL_TABS;

    const normalizedSearch = searchQuery.trim().toLowerCase();
    const filteredProposals = proposals.filter((p) => {
        const effStatus = getOfficialStatus(p);
        const matchesTab =
            statusFilter === 'all'
                ? true
                : statusFilter === 'Pending'
                  ? isAdmin
                      ? effStatus === 'Pending'
                      : !['Accept', 'Hold', 'Reject'].includes(effStatus)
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

    const renderPrincipalVerdictNotice = (p) => {
        const eff = getOfficialStatus(p);
        const violations = Array.isArray(p.rule_violations) ? p.rule_violations : [];

        if (eff === 'Accept') {
            return (
                <div className="verdict-notice notice-success">
                    <div className="verdict-notice-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--status-approved)', fontWeight: 700, fontSize: '0.88rem' }}>
                            <CheckCircle2 size={17} />
                            <span>Accepted by Administrator</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }} className="tabular">
                            {p.decided_at && (
                                <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                                    Decided {new Date(p.decided_at).toLocaleString()}
                                </span>
                            )}
                        </div>
                    </div>
                    {p.admin_note && (
                        <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-primary)', fontWeight: 600 }}>
                            Admin Remark: {p.admin_note}
                        </p>
                    )}
                    {p.ai_explanation && (
                        <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                            {p.ai_explanation}
                        </p>
                    )}
                </div>
            );
        }

        if (eff === 'Hold') {
            return (
                <div className="verdict-notice notice-warning">
                    <div className="verdict-notice-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--status-flagged)', fontWeight: 700, fontSize: '0.88rem' }}>
                            <PauseCircle size={17} />
                            <span>Proposal Placed on Hold by Administrator</span>
                        </div>
                        {p.decided_at && (
                            <span className="tabular" style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                                Updated {new Date(p.decided_at).toLocaleString()}
                            </span>
                        )}
                    </div>
                    <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-primary)', lineHeight: 1.55 }}>
                        {p.admin_note
                            ? `Admin Remark: ${p.admin_note}`
                            : 'This proposal has been placed on Hold by the administrator for additional verification or budget review.'}
                    </p>
                    {p.ai_explanation && (
                        <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                            {p.ai_explanation}
                        </p>
                    )}
                </div>
            );
        }

        if (eff === 'Reject') {
            return (
                <div className="verdict-notice notice-danger">
                    <div className="verdict-notice-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--status-rejected)', fontWeight: 700, fontSize: '0.88rem' }}>
                            <AlertTriangle size={17} />
                            <span>Proposal Rejected by Administrator</span>
                        </div>
                        {p.decided_at && (
                            <span className="tabular" style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                                Decided {new Date(p.decided_at).toLocaleString()}
                            </span>
                        )}
                    </div>
                    {p.admin_note && (
                        <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-primary)', fontWeight: 600 }}>
                            Admin Remark: {p.admin_note}
                        </p>
                    )}
                    {p.ai_explanation && (
                        <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                            {p.ai_explanation}
                        </p>
                    )}
                    {violations.length > 0 && (
                        <div className="issue-chip-list" style={{ marginTop: '0.25rem' }}>
                            {violations.slice(0, 4).map((v, i) => (
                                <span key={`${v.code || i}-${i}`} className="issue-chip">
                                    {v.code}: {v.message}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            );
        }

        if (eff === 'Validated') {
            return (
                <div className="verdict-notice notice-pending" style={{ borderColor: 'var(--accent-primary-border)', background: 'var(--accent-primary-soft)' }}>
                    <div className="verdict-notice-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--accent-blue)', fontWeight: 700, fontSize: '0.86rem' }}>
                            <BrainCircuit size={16} />
                            <span>AI Audit Completed — Awaiting Administrator Decision</span>
                        </div>
                        <span className="badge badge-info">Under Admin Review</span>
                    </div>
                    <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                        Automated validation has been completed. An administrator will finalize the status as Accept, Hold, or Reject. Click <strong>Refresh Status</strong> to check for the final decision.
                    </p>
                </div>
            );
        }

        return (
            <div className="verdict-notice notice-pending">
                <div className="verdict-notice-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-secondary)', fontWeight: 700, fontSize: '0.86rem' }}>
                        <Clock size={16} />
                        <span>Pending Administrator Validation</span>
                    </div>
                    <span className="badge badge-neutral">Awaiting Review</span>
                </div>
                <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                    Your submission is queued for administrator AI audit and decision. Click <strong>Refresh Status</strong> above to check for updates.
                </p>
            </div>
        );
    };

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow={isAdmin ? 'Underwriting & Final Decision Queue' : 'Submitted Grant Requests'}
                title="Proposals"
                subtitle={
                    isAdmin
                        ? 'Run AI validation audits and assign final Accept, Hold, or Reject decisions.'
                        : 'Track your submitted proposals and view administrator approval, hold, or rejection updates.'
                }
                actions={
                    <>
                        {lastChecked && (
                            <span className="tabular" style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                                Checked {lastChecked.toLocaleTimeString()}
                            </span>
                        )}
                        <button
                            type="button"
                            className="btn"
                            onClick={() => fetchProposals(true)}
                            disabled={refreshing || loading}
                        >
                            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
                            {refreshing ? 'Refreshing...' : 'Refresh Status'}
                        </button>
                        {!isAdmin && (
                            <Link to="/new-proposal" className="btn btn-primary">
                                <PlusCircle size={15} />
                                New Proposal
                            </Link>
                        )}
                    </>
                }
            />

            {!isAdmin && !loading && decidedCount > 0 && !dismissedPrincipalAlert && (
                <StatusBanner
                    type={statusCounts.Reject > 0 || statusCounts.Hold > 0 ? 'warning' : 'success'}
                    title="Administrator Decision Updates"
                    message={`${decidedCount} of your proposal(s) finalized: ${statusCounts.Accept} Accepted, ${statusCounts.Hold} On Hold, ${statusCounts.Reject} Rejected.`}
                    onDismiss={() => setDismissedPrincipalAlert(true)}
                />
            )}

            {isAdmin && deleteState.error && (
                <StatusBanner
                    type="error"
                    message={deleteState.error}
                    onDismiss={() => setDeleteState((prev) => ({ ...prev, error: null }))}
                />
            )}
            {isAdmin && deleteState.success && (
                <StatusBanner
                    type="success"
                    message={deleteState.success}
                    onDismiss={() => setDeleteState((prev) => ({ ...prev, success: null }))}
                />
            )}

            {loading ? (
                <>
                    <SkeletonKpiGrid count={4} />
                    {isAdmin ? <SkeletonTable rows={6} cols={6} /> : <SkeletonCards count={3} />}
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
                            meta={isAdmin ? 'Active records' : 'Submitted by your school'}
                        />
                        <KpiCard
                            label="Accepted"
                            value={statusCounts.Accept.toLocaleString()}
                            tone="success"
                            icon={<CheckCircle2 size={16} />}
                            meta="Final admin approval"
                        />
                        <KpiCard
                            label="On Hold / Rejected"
                            value={(statusCounts.Hold + statusCounts.Reject).toLocaleString()}
                            tone="warning"
                            icon={<AlertTriangle size={16} />}
                            meta={`${statusCounts.Hold} Hold • ${statusCounts.Reject} Reject`}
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

                        <div className="segmented-tabs" role="tablist" aria-label="Filter proposals by status">
                            {tabs.map((tab) => (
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
                                    ? isAdmin
                                        ? 'Submitted school proposals will appear here for underwriting.'
                                        : 'Submit your first infrastructure proposal to start validation review.'
                                    : 'Adjust your search query or status filter to inspect other proposals.'
                            }
                            action={
                                proposals.length > 0 ? (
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
                                ) : !isAdmin ? (
                                    <Link to="/new-proposal" className="btn btn-primary">
                                        <PlusCircle size={15} /> Submit First Proposal
                                    </Link>
                                ) : null
                            }
                        />
                    ) : isAdmin ? (
                        <div className="data-table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>ID</th>
                                        <th>Institution</th>
                                        <th>Category</th>
                                        <th>Status</th>
                                        <th>AI Rec</th>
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
                                        const aiCls =
                                            p.verdict === 'Accept'
                                                ? 'badge-success'
                                                : p.verdict === 'Flag'
                                                  ? 'badge-warning'
                                                  : p.verdict === 'Reject'
                                                    ? 'badge-danger'
                                                    : 'badge-neutral';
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
                                                <td>{renderStatusBadge(p.status)}</td>
                                                <td>
                                                    <span className={`badge ${aiCls}`}>{p.verdict || '—'}</span>
                                                </td>
                                                <td className="tabular" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                                                    ₹{p.funding_requested?.toLocaleString() ?? '0'}
                                                </td>
                                                <td>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: '100px' }}>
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
                                                            <BrainCircuit size={14} /> {p.verdict ? 'Review & Decide' : 'Validate'}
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
                    ) : (
                        <div style={{ display: 'grid', gap: '1rem' }}>
                            {filteredProposals.map((p) => {
                                const score = typeof p.risk_score === 'number' ? p.risk_score : null;
                                return (
                                    <article key={p.proposal_id} className="proposal-status-card">
                                        <div className="proposal-card-header">
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                                                    <span className="tabular" style={{ fontWeight: 800, color: 'var(--accent-blue)', fontSize: '0.92rem' }}>
                                                        Proposal #{p.proposal_id}
                                                    </span>
                                                    <span className="badge badge-neutral">{p.intervention_type}</span>
                                                    {renderStatusBadge(p.status)}
                                                </div>
                                                <h3 style={{ margin: '0.35rem 0 0', fontSize: '1.08rem', fontWeight: 800 }}>
                                                    {p.school_name}
                                                </h3>
                                            </div>
                                            <div className="tabular" style={{ textAlign: 'right' }}>
                                                <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                                                    Funding Requested
                                                </div>
                                                <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                                                    ₹{p.funding_requested?.toLocaleString() ?? '0'}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="proposal-meta-grid tabular">
                                            <div>
                                                <div className="kpi-label">UDISE Code</div>
                                                <div style={{ fontWeight: 700, marginTop: '2px' }}>{p.school_pseudocode}</div>
                                            </div>
                                            <div>
                                                <div className="kpi-label">Submitted Date</div>
                                                <div style={{ fontWeight: 600, marginTop: '2px' }}>
                                                    {p.submitted_at ? new Date(p.submitted_at).toLocaleDateString() : 'N/A'}
                                                </div>
                                            </div>
                                            <div>
                                                <div className="kpi-label">AI Risk Score</div>
                                                <div style={{ fontWeight: 700, marginTop: '2px' }}>
                                                    {score !== null ? `${score.toFixed(1)} (${p.risk_level || 'Assessed'})` : 'Pending'}
                                                </div>
                                            </div>
                                            <div>
                                                <div className="kpi-label">Confidence</div>
                                                <div style={{ fontWeight: 700, marginTop: '2px' }}>
                                                    {typeof p.confidence === 'number' ? `${(p.confidence * 100).toFixed(1)}%` : 'Pending'}
                                                </div>
                                            </div>
                                        </div>

                                        {renderPrincipalVerdictNotice(p)}
                                    </article>
                                );
                            })}
                        </div>
                    )}
                </>
            )}

            {isAdmin && (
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
            )}
        </div>
    );
};

export default ProposalsList;
