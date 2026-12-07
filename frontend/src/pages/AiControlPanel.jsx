import React, { useState, useEffect, useRef } from 'react';
import {
    Activity,
    PlayCircle,
    RotateCcw,
    ShieldAlert,
    Zap,
    History,
    RefreshCw,
} from 'lucide-react';
import api from '../api';
import {
    PageHeader,
    KpiCard,
    StatusBanner,
    EmptyState,
    SkeletonPanel,
    ConfirmDialog,
} from '../components/UiPrimitives';

function formatVersionTimestamp(versionStr) {
    if (!versionStr) return 'Unknown version';
    const match = String(versionStr).match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})$/);
    if (!match) return String(versionStr);
    const [, y, m, d, hh, mm, ss] = match;
    const dt = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}Z`);
    return Number.isNaN(dt.getTime()) ? String(versionStr) : dt.toLocaleString();
}

const AiControlPanel = () => {
    const [modelVersions, setModelVersions] = useState([]);
    const [stats, setStats] = useState(null);
    const [trainingStatus, setTrainingStatus] = useState(false);
    const [rollbackStatus, setRollbackStatus] = useState(null);
    const [loading, setLoading] = useState(true);
    const [banner, setBanner] = useState(null);
    const [confirmAction, setConfirmAction] = useState(null);
    const pollRef = useRef(null);

    const fetchSystemData = async () => {
        setLoading(true);
        try {
            const [modelsRes, statsRes] = await Promise.all([
                api.get('/models/versions'),
                api.get('/data/stats'),
            ]);
            setModelVersions(modelsRes.data?.versions || []);
            setStats(statsRes.data || null);
        } catch (err) {
            setBanner({
                type: 'error',
                message: err.response?.data?.detail || 'Failed to load AI control panel data.',
            });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchSystemData();
        return () => {
            if (pollRef.current) clearInterval(pollRef.current);
        };
    }, []);

    const executeRetrain = async () => {
        setConfirmAction(null);
        setTrainingStatus(true);
        setBanner(null);
        try {
            await api.post('/data/retrain');
            setBanner({ type: 'info', message: 'Retraining started in background. Monitoring progress...' });

            if (pollRef.current) clearInterval(pollRef.current);
            pollRef.current = setInterval(async () => {
                try {
                    const stRes = await api.get('/data/training-status');
                    const st = stRes.data;
                    if (st.status === 'completed' || st.status === 'complete') {
                        clearInterval(pollRef.current);
                        pollRef.current = null;
                        setTrainingStatus(false);
                        setBanner({ type: 'success', message: st.message || 'Model retraining completed.' });
                        await fetchSystemData();
                    } else if (st.status === 'failed') {
                        clearInterval(pollRef.current);
                        pollRef.current = null;
                        setTrainingStatus(false);
                        setBanner({ type: 'error', message: st.message || 'Model retraining failed.' });
                    }
                } catch {
                    clearInterval(pollRef.current);
                    pollRef.current = null;
                    setTrainingStatus(false);
                }
            }, 2000);
        } catch (err) {
            setTrainingStatus(false);
            setBanner({
                type: 'error',
                message: err.response?.data?.detail || 'Could not start retraining.',
            });
        }
    };

    const executeRollback = async (versionId) => {
        setConfirmAction(null);
        setRollbackStatus(versionId);
        setBanner(null);
        try {
            await api.post(`/models/rollback/${encodeURIComponent(versionId)}`);
            setBanner({ type: 'success', message: `Successfully rolled back models to ${versionId}.` });
            await fetchSystemData();
        } catch (err) {
            setBanner({
                type: 'error',
                message: err.response?.data?.detail || 'Model rollback failed.',
            });
        } finally {
            setRollbackStatus(null);
        }
    };

    if (loading) {
        return (
            <div className="animate-fade-in">
                <PageHeader
                    eyebrow="Model Governance"
                    title="AI Control"
                    subtitle="Manage systemic intelligence lifecycles, artifact snapshots, and historical rollbacks."
                />
                <div className="split-grid-balanced">
                    <SkeletonPanel height={300} />
                    <SkeletonPanel height={300} />
                </div>
            </div>
        );
    }

    const validatorFeatures = stats?.models?.validator?.n_features ?? stats?.models?.features?.feature_count ?? '--';
    const datasetRows = stats?.dataset?.rows ?? 0;

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Model Governance & Rollback"
                title="AI Control"
                subtitle="Monitor active model telemetry, initiate retraining cycles, and revert artifact snapshots."
            />

            {banner && (
                <StatusBanner
                    type={banner.type}
                    message={banner.message}
                    onDismiss={() => setBanner(null)}
                />
            )}

            <div className="split-grid-balanced">
                {/* Version History */}
                <div>
                    <div className="section-header">
                        <div className="section-header-title">
                            <History size={18} color="var(--accent-blue)" />
                            <h2>Temporal Weights</h2>
                        </div>
                        <span className="badge badge-neutral">{modelVersions.length} snapshots</span>
                    </div>

                    <div className="glass-panel" style={{ overflow: 'hidden' }}>
                        {modelVersions.length === 0 ? (
                            <EmptyState
                                icon={<History size={24} />}
                                title="No Model Snapshots Found"
                                description="Run a training cycle to record versioned model weights."
                            />
                        ) : (
                            <div>
                                {modelVersions.map((v, i) => {
                                    const versionId = typeof v === 'string' ? v : v.version;
                                    const artifactCount = typeof v === 'object' && Array.isArray(v.artifacts) ? v.artifacts.length : null;
                                    const isActive = i === 0;
                                    return (
                                        <div
                                            key={versionId}
                                            style={{
                                                padding: '1.05rem 1.25rem',
                                                borderBottom: i === modelVersions.length - 1 ? 'none' : '1px solid var(--border-subtle)',
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                gap: '1rem',
                                                backgroundColor: isActive ? 'var(--accent-primary-soft)' : 'transparent',
                                            }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', minWidth: 0 }}>
                                                <div
                                                    style={{
                                                        width: '9px',
                                                        height: '9px',
                                                        borderRadius: '50%',
                                                        flexShrink: 0,
                                                        backgroundColor: isActive ? 'var(--status-approved)' : 'var(--text-muted)',
                                                    }}
                                                />
                                                <div style={{ minWidth: 0 }}>
                                                    <div className="tabular" style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                                                        {formatVersionTimestamp(versionId)}
                                                    </div>
                                                    <div className="tabular" style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                                                        {versionId}
                                                        {artifactCount !== null ? ` • ${artifactCount} artifacts` : ''} •{' '}
                                                        {isActive ? 'Current Active State' : 'Legacy Snapshot'}
                                                    </div>
                                                </div>
                                            </div>

                                            {!isActive ? (
                                                <button
                                                    type="button"
                                                    onClick={() => setConfirmAction({ type: 'rollback', versionId })}
                                                    disabled={rollbackStatus !== null}
                                                    className="btn btn-sm"
                                                >
                                                    {rollbackStatus === versionId ? (
                                                        <RefreshCw className="animate-spin" size={13} />
                                                    ) : (
                                                        <RotateCcw size={13} />
                                                    )}
                                                    Rollback
                                                </button>
                                            ) : (
                                                <span className="badge badge-success">Active</span>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>

                {/* Operations & Telemetry */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                    <div className="section-card">
                        <div className="section-header">
                            <div className="section-header-title">
                                <Zap size={18} color="var(--status-flagged)" />
                                <h2>Operations</h2>
                            </div>
                        </div>
                        <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: '1.25rem' }}>
                            Re-initialize the Random Forest validator, XGBoost enrollment forecaster, and Isolation Forest anomaly detector on the active corpus (<strong className="tabular">{datasetRows.toLocaleString()}</strong> schools).
                        </p>
                        <button
                            type="button"
                            className="btn btn-primary"
                            style={{ width: '100%' }}
                            onClick={() => setConfirmAction({ type: 'retrain' })}
                            disabled={trainingStatus}
                        >
                            {trainingStatus ? <Activity className="animate-spin" size={16} /> : <PlayCircle size={16} />}
                            {trainingStatus ? 'Training Models...' : 'Initiate Full Retraining'}
                        </button>
                    </div>

                    <div className="section-card">
                        <div className="section-header">
                            <div className="section-header-title">
                                <ShieldAlert size={18} color="var(--accent-purple)" />
                                <h2>Model Telemetry</h2>
                            </div>
                            <span className="badge badge-success">Synchronized</span>
                        </div>

                        <div className="kpi-grid kpi-grid-2" style={{ marginBottom: '1rem' }}>
                            <KpiCard label="Active Features" value={validatorFeatures} />
                            <KpiCard label="Training Rows" value={datasetRows.toLocaleString()} />
                        </div>

                        <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                            Isolation Forest unsupervised anomaly scan and Random Forest validator are synchronized with the active artifact snapshot.
                        </p>
                    </div>
                </div>
            </div>

            <ConfirmDialog
                open={Boolean(confirmAction)}
                title={
                    confirmAction?.type === 'rollback'
                        ? `Rollback to Snapshot ${confirmAction.versionId}?`
                        : 'Initiate Full Model Retraining?'
                }
                description={
                    confirmAction?.type === 'rollback'
                        ? `This reverts active validator, forecaster, and anomaly detector artifacts back to ${confirmAction.versionId}.`
                        : 'This starts a background retraining pipeline across all ML underwriting models using the current dataset.'
                }
                confirmLabel={confirmAction?.type === 'rollback' ? 'Confirm Rollback' : 'Start Retraining'}
                tone={confirmAction?.type === 'rollback' ? 'danger' : 'warning'}
                onConfirm={() => {
                    if (confirmAction?.type === 'rollback') {
                        executeRollback(confirmAction.versionId);
                    } else {
                        executeRetrain();
                    }
                }}
                onCancel={() => setConfirmAction(null)}
            />
        </div>
    );
};

export default AiControlPanel;
