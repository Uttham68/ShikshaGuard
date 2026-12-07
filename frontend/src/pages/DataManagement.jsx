import React, { useEffect, useState, useCallback } from 'react';
import {
    Upload,
    Activity,
    Database,
    AlertTriangle,
    CheckCircle,
    RefreshCw,
    Download,
    BarChart3,
    FileText,
    Zap,
    AlertCircle,
    Copy,
    Eye,
} from 'lucide-react';
import api from '../api';
import {
    PageHeader,
    KpiCard,
    StatusBanner,
    SkeletonKpiGrid,
    ConfirmDialog,
} from '../components/UiPrimitives';

function formatDetailError(detail, fallback) {
    if (!detail) return fallback;
    if (typeof detail === 'string') return detail;
    if (typeof detail === 'object') {
        const missing = Array.isArray(detail.missing) ? detail.missing.join(', ') : '';
        return [detail.error, missing ? `Missing: ${missing}` : '', detail.hint].filter(Boolean).join('. ') || fallback;
    }
    return fallback;
}

const DataManagement = () => {
    const [stats, setStats] = useState(null);
    const [loading, setLoading] = useState(true);
    const [statsError, setStatsError] = useState(null);
    const [uploadState, setUploadState] = useState({ uploading: false, error: null, success: null });
    const [trainingState, setTrainingState] = useState({ status: 'idle', message: '', logs: '', error: null });
    const [confirmRetrainOpen, setConfirmRetrainOpen] = useState(false);
    const [preview, setPreview] = useState(null);
    const [previewError, setPreviewError] = useState(null);
    const [showPreview, setShowPreview] = useState(false);
    const [showLogs, setShowLogs] = useState(false);
    const [copiedLogs, setCopiedLogs] = useState(false);
    const [dragOver, setDragOver] = useState(false);

    const fetchStats = useCallback(async () => {
        try {
            const response = await api.get('/data/stats');
            setStats(response.data);
            setStatsError(null);
        } catch (err) {
            setStatsError(formatDetailError(err.response?.data?.detail, 'Failed to fetch dataset statistics.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchStats();
        api.get('/data/training-status')
            .then((res) => {
                const d = res.data || {};
                if (d.status && d.status !== 'idle') {
                    setTrainingState({
                        status: d.status,
                        message: d.message || '',
                        logs: d.log_tail || d.logs || '',
                        error: d.status === 'failed' ? d.message || 'Training failed' : null,
                    });
                }
            })
            .catch(() => {});
    }, [fetchStats]);

    useEffect(() => {
        if (trainingState.status !== 'running') return;

        const pollTrainingStatus = async () => {
            try {
                const response = await api.get('/data/training-status');
                const d = response.data || {};
                setTrainingState((prev) => ({
                    ...prev,
                    status: d.status || prev.status,
                    message: d.message || prev.message,
                    logs: d.log_tail || d.logs || prev.logs,
                    error: d.status === 'failed' ? d.message || 'Training failed' : null,
                }));

                if (d.status === 'completed' || d.status === 'complete') {
                    fetchStats();
                }
            } catch (err) {
                console.error('Polling error:', err);
            }
        };

        const interval = setInterval(pollTrainingStatus, 2000);
        return () => clearInterval(interval);
    }, [trainingState.status, fetchStats]);

    const uploadCsvFile = async (file) => {
        if (!file) return;
        setUploadState({ uploading: true, error: null, success: null });

        try {
            const formData = new FormData();
            formData.append('file', file);

            const res = await api.post('/data/upload', formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            });

            setUploadState({
                uploading: false,
                error: null,
                success: res.data?.message || 'Dataset uploaded and merged successfully!',
            });
            setPreview(null);
            setShowPreview(false);
            await fetchStats();
        } catch (err) {
            setUploadState({
                uploading: false,
                error: formatDetailError(err.response?.data?.detail, 'Upload failed'),
                success: null,
            });
        }
    };

    const handleFileUpload = async (event) => {
        const file = event.target.files?.[0];
        if (file) {
            await uploadCsvFile(file);
        }
        event.target.value = '';
    };

    const handleDrop = async (e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer?.files?.[0];
        if (file) {
            await uploadCsvFile(file);
        }
    };

    const startRetrain = async () => {
        setConfirmRetrainOpen(false);
        setTrainingState({ status: 'running', message: 'Starting training...', logs: '', error: null });

        try {
            const res = await api.post('/data/retrain');
            setTrainingState((prev) => ({
                ...prev,
                message: res.data?.message || prev.message,
            }));
        } catch (err) {
            setTrainingState({
                status: 'failed',
                message: '',
                logs: '',
                error: formatDetailError(err.response?.data?.detail, 'Failed to start training'),
            });
        }
    };

    const handleShowPreview = async () => {
        if (showPreview) {
            setShowPreview(false);
            return;
        }
        setPreviewError(null);
        try {
            const response = await api.get('/data/preview', { params: { n: 15 } });
            setPreview(response.data);
            setShowPreview(true);
        } catch (err) {
            setPreviewError(formatDetailError(err.response?.data?.detail, 'Failed to fetch dataset preview.'));
        }
    };

    const handleDownloadTemplate = async () => {
        try {
            const response = await api.get('/data/template');
            const example = response.data?.example_row || {};
            const headers = Object.keys(example);
            const values = headers.map((k) => {
                const v = example[k] ?? '';
                const s = String(v);
                return s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
            });
            const csv = response.data?.csv || `${headers.join(',')}\n${values.join(',')}\n`;
            const blob = new Blob([csv], { type: 'text/csv' });
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'dataset_template.csv';
            a.click();
            window.URL.revokeObjectURL(url);
        } catch (err) {
            setUploadState((prev) => ({
                ...prev,
                error: formatDetailError(err.response?.data?.detail, 'Failed to download template.'),
            }));
        }
    };

    const handleCopyLogs = async () => {
        try {
            await navigator.clipboard.writeText(trainingState.logs || '');
            setCopiedLogs(true);
            setTimeout(() => setCopiedLogs(false), 2000);
        } catch {
            setPreviewError('Could not copy logs to clipboard.');
        }
    };

    const isComplete = trainingState.status === 'completed' || trainingState.status === 'complete';
    const labelDist = stats?.dataset?.label_distribution || {};
    const totalRows = stats?.dataset?.rows ?? 0;

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Training Corpus & Pipelines"
                title="Dataset & Models"
                subtitle="Ingest verified UDISE+ CSV datasets, preview schema rows, and retrain underwriting models."
            />

            {statsError && (
                <StatusBanner type="error" message={statsError} onDismiss={() => setStatsError(null)} />
            )}

            {loading ? (
                <SkeletonKpiGrid count={4} />
            ) : (
                stats && (
                    <div className="kpi-grid kpi-grid-4">
                        <KpiCard
                            label="Total Records"
                            value={totalRows.toLocaleString()}
                            icon={<Database size={16} />}
                            meta="Rows in active dataset"
                        />
                        <KpiCard
                            label="Accept Class"
                            value={(labelDist.Accept ?? 0).toLocaleString()}
                            tone="success"
                            icon={<CheckCircle size={16} />}
                            meta={totalRows > 0 ? `${(((labelDist.Accept ?? 0) / totalRows) * 100).toFixed(1)}% share` : 'Approval label'}
                        />
                        <KpiCard
                            label="Flag Class"
                            value={(labelDist.Flag ?? 0).toLocaleString()}
                            tone="warning"
                            icon={<AlertTriangle size={16} />}
                            meta={totalRows > 0 ? `${(((labelDist.Flag ?? 0) / totalRows) * 100).toFixed(1)}% share` : 'Review label'}
                        />
                        <KpiCard
                            label="Reject Class"
                            value={(labelDist.Reject ?? 0).toLocaleString()}
                            tone="danger"
                            icon={<AlertCircle size={16} />}
                            meta={totalRows > 0 ? `${(((labelDist.Reject ?? 0) / totalRows) * 100).toFixed(1)}% share` : 'Rejection label'}
                        />
                    </div>
                )
            )}

            <div className="split-grid-balanced" style={{ marginBottom: '1.5rem' }}>
                {/* Upload Section */}
                <div className="section-card">
                    <div className="section-header">
                        <div className="section-header-title">
                            <Upload size={18} color="var(--accent-cyan)" />
                            <h2>Upload Dataset</h2>
                        </div>
                    </div>

                    <div
                        onDragOver={(e) => {
                            e.preventDefault();
                            setDragOver(true);
                        }}
                        onDragLeave={() => setDragOver(false)}
                        onDrop={handleDrop}
                        style={{
                            border: `2px dashed ${dragOver ? 'var(--accent-primary)' : 'var(--border-default)'}`,
                            borderRadius: 'var(--radius-lg)',
                            padding: '2rem 1.5rem',
                            textAlign: 'center',
                            cursor: 'pointer',
                            transition: 'border-color 150ms ease, background-color 150ms ease',
                            marginBottom: '1.25rem',
                            background: dragOver ? 'var(--accent-primary-soft)' : 'var(--bg-elevated)',
                        }}
                    >
                        <input
                            type="file"
                            accept=".csv"
                            onChange={handleFileUpload}
                            disabled={uploadState.uploading}
                            style={{ display: 'none' }}
                            id="csv-upload"
                        />
                        <label htmlFor="csv-upload" style={{ cursor: 'pointer', display: 'block' }}>
                            <Upload size={28} color="var(--accent-cyan)" style={{ margin: '0 auto 0.65rem', display: 'block' }} />
                            <div style={{ fontWeight: 700, fontSize: '0.94rem', color: 'var(--text-primary)', marginBottom: '0.25rem' }}>
                                {uploadState.uploading ? 'Uploading CSV...' : 'Drag CSV here or click to browse'}
                            </div>
                            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                                Accepts .csv files matching the UDISE+ baseline template
                            </div>
                        </label>
                    </div>

                    {uploadState.success && (
                        <StatusBanner
                            type="success"
                            message={uploadState.success}
                            onDismiss={() => setUploadState((prev) => ({ ...prev, success: null }))}
                        />
                    )}
                    {uploadState.error && (
                        <StatusBanner
                            type="error"
                            message={uploadState.error}
                            onDismiss={() => setUploadState((prev) => ({ ...prev, error: null }))}
                        />
                    )}

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                        <button
                            type="button"
                            onClick={handleDownloadTemplate}
                            className="btn"
                            style={{ flex: 1 }}
                        >
                            <Download size={15} />
                            Download CSV Template
                        </button>
                        <button
                            type="button"
                            onClick={handleShowPreview}
                            className="btn"
                        >
                            <Eye size={15} />
                            {showPreview ? 'Hide Preview' : 'Preview Dataset'}
                        </button>
                    </div>
                </div>

                {/* Training Section */}
                <div className="section-card">
                    <div className="section-header">
                        <div className="section-header-title">
                            <Zap size={18} color="var(--accent-amber)" />
                            <h2>Model Training</h2>
                        </div>
                        <span
                            className={`badge ${
                                trainingState.status === 'running'
                                    ? 'badge-info'
                                    : isComplete
                                      ? 'badge-success'
                                      : trainingState.status === 'failed'
                                        ? 'badge-danger'
                                        : 'badge-neutral'
                            }`}
                        >
                            {trainingState.status}
                        </span>
                    </div>

                    {trainingState.status === 'idle' ? (
                        <>
                            <div className="rule-check-item severity-info" style={{ padding: '1.15rem', marginBottom: '1.25rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.45rem', color: 'var(--text-primary)', fontWeight: 700 }}>
                                    <BarChart3 size={16} color="var(--accent-blue)" />
                                    <span>Pipeline Ready</span>
                                </div>
                                <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', margin: 0 }}>
                                    Retrain the Random Forest validator, XGBoost enrollment forecaster, and Isolation Forest anomaly detector on the active dataset.
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={() => setConfirmRetrainOpen(true)}
                                className="btn btn-primary"
                                style={{ width: '100%' }}
                            >
                                <RefreshCw size={16} />
                                Start Full Retrain
                            </button>
                        </>
                    ) : trainingState.status === 'running' ? (
                        <>
                            <div className="rule-check-item severity-supporting" style={{ padding: '1.15rem', marginBottom: '1.25rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.6rem', color: 'var(--text-primary)', fontWeight: 700 }}>
                                    <Activity className="animate-spin" size={16} color="var(--status-approved)" />
                                    <span>Training in Progress</span>
                                </div>
                                <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', margin: '0 0 0.85rem' }}>
                                    {trainingState.message || 'Training ML models in background...'}
                                </p>
                                <div className="progress-track">
                                    <div className="progress-fill-indeterminate" />
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => setShowLogs((prev) => !prev)}
                                className="btn"
                                style={{ width: '100%' }}
                            >
                                <Eye size={15} />
                                {showLogs ? 'Hide Training Logs' : 'Show Training Logs'}
                            </button>
                        </>
                    ) : isComplete ? (
                        <>
                            <StatusBanner
                                type="success"
                                title="Training Complete"
                                message={trainingState.message || 'All models have been retrained and deployed.'}
                            />

                            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    onClick={() => setTrainingState({ status: 'idle', message: '', logs: '', error: null })}
                                    className="btn btn-primary"
                                    style={{ flex: 1 }}
                                >
                                    Run Another Cycle
                                </button>
                                {trainingState.logs && (
                                    <button
                                        type="button"
                                        onClick={() => setShowLogs((prev) => !prev)}
                                        className="btn"
                                    >
                                        {showLogs ? 'Hide Logs' : 'View Logs'}
                                    </button>
                                )}
                            </div>
                        </>
                    ) : (
                        <>
                            <StatusBanner
                                type="error"
                                title="Training Failed"
                                message={trainingState.error || trainingState.message || 'Training failed.'}
                            />

                            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    onClick={() => setTrainingState({ status: 'idle', message: '', logs: '', error: null })}
                                    className="btn btn-primary"
                                    style={{ flex: 1 }}
                                >
                                    Reset &amp; Retry
                                </button>
                                {trainingState.logs && (
                                    <button
                                        type="button"
                                        onClick={() => setShowLogs((prev) => !prev)}
                                        className="btn"
                                    >
                                        {showLogs ? 'Hide Logs' : 'View Logs'}
                                    </button>
                                )}
                            </div>
                        </>
                    )}
                </div>
            </div>

            {previewError && (
                <StatusBanner type="error" message={previewError} onDismiss={() => setPreviewError(null)} />
            )}

            {/* Training Logs Section */}
            {showLogs && trainingState.status !== 'idle' && (
                <div className="section-card" style={{ marginBottom: '1.5rem' }}>
                    <div className="section-header">
                        <div className="section-header-title">
                            <FileText size={18} color="var(--accent-blue)" />
                            <h3>Training Logs</h3>
                        </div>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <button type="button" onClick={handleCopyLogs} className="btn btn-sm">
                                <Copy size={14} />
                                {copiedLogs ? 'Copied!' : 'Copy Logs'}
                            </button>
                            <button type="button" onClick={() => setShowLogs(false)} className="btn btn-sm btn-ghost">
                                Hide
                            </button>
                        </div>
                    </div>

                    <div
                        style={{
                            background: 'var(--code-bg)',
                            borderRadius: 'var(--radius)',
                            padding: '1.15rem',
                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                            fontSize: '0.8rem',
                            lineHeight: 1.6,
                            color: 'var(--code-text)',
                            maxHeight: '360px',
                            overflowY: 'auto',
                            border: '1px solid var(--border-subtle)',
                        }}
                    >
                        <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordWrap: 'break-word' }}>
                            {trainingState.logs || 'Awaiting logs...'}
                        </pre>
                    </div>
                </div>
            )}

            {/* Dataset Preview Section */}
            {preview && showPreview && (
                <div className="section-card">
                    <div className="section-header">
                        <div className="section-header-title">
                            <Eye size={18} color="var(--accent-blue)" />
                            <h3 className="tabular">Dataset Preview ({preview.rows ?? 0} rows)</h3>
                        </div>
                        <button type="button" onClick={() => setShowPreview(false)} className="btn btn-sm btn-ghost">
                            Hide
                        </button>
                    </div>

                    <div className="data-table-wrap" style={{ maxHeight: '420px', overflow: 'auto' }}>
                        <table style={{ fontSize: '0.82rem' }}>
                            <thead>
                                <tr>
                                    {(preview.columns || []).map((col) => (
                                        <th key={col}>{col}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {(preview.data || []).map((row, idx) => (
                                    <tr key={row.pseudocode ?? idx}>
                                        {(preview.columns || []).map((col) => {
                                            const cell = row[col];
                                            return (
                                                <td key={col} className="tabular" style={{ whiteSpace: 'nowrap' }}>
                                                    {cell === null || cell === undefined ? '-' : String(cell).substring(0, 30)}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            <ConfirmDialog
                open={confirmRetrainOpen}
                title="Start Full Model Retraining?"
                description="This re-runs Random Forest validation, XGBoost forecasting, and Isolation Forest training on the current dataset. Active inference remains available during background training."
                confirmLabel="Start Retraining"
                tone="warning"
                onConfirm={startRetrain}
                onCancel={() => setConfirmRetrainOpen(false)}
            />
        </div>
    );
};

export default DataManagement;
