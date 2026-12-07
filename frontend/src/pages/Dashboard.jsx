import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    School,
    FileText,
    CheckCircle,
    Bell,
    AlertTriangle,
    TrendingDown,
    Target,
    TrendingUp,
    ShieldAlert,
    X,
    ChevronRight,
    Users,
    Building,
    PlusCircle,
    ArrowRight,
} from 'lucide-react';
import api from '../api';
import {
    PageHeader,
    KpiCard,
    StatusBanner,
    EmptyState,
    SkeletonKpiGrid,
    SkeletonPanel,
    SkeletonTable,
} from '../components/UiPrimitives';

const FACILITY_ITEMS = [
    { key: 'has_girls_toilet', label: 'Girls Toilet' },
    { key: 'has_boys_toilet', label: 'Boys Toilet' },
    { key: 'has_handwash', label: 'Handwash Stations' },
    { key: 'has_ramp', label: 'Barrier-Free Ramp' },
    { key: 'has_electricity', label: 'Grid Electricity' },
    { key: 'has_boundary_wall', label: 'Boundary Wall' },
    { key: 'has_library', label: 'Library' },
    { key: 'has_internet', label: 'Internet' },
];

const Dashboard = () => {
    const userRole = localStorage.getItem('role');
    const isPrincipal = userRole === 'principal';

    const [stats, setStats] = useState(null);
    const [schoolDetail, setSchoolDetail] = useState(null);
    const [alerts, setAlerts] = useState({ alerts: [] });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [issueDrilldown, setIssueDrilldown] = useState({
        open: false,
        loading: false,
        data: null,
        error: null,
        code: '',
    });

    useEffect(() => {
        const fetchData = async () => {
            try {
                if (isPrincipal) {
                    const [profileRes, proposalsRes] = await Promise.all([
                        api.get('/auth/me'),
                        api.get('/my-proposals'),
                    ]);

                    const profile = profileRes.data;
                    const school = profile?.school || null;
                    const proposals = proposalsRes.data?.proposals || [];

                    setSchoolDetail(school);
                    setStats({
                        summary: {
                            total_schools: school ? 1 : 0,
                            total_proposals: proposals.length,
                            validated: proposals.filter((p) => Boolean(p.verdict)).length,
                            approved: proposals.filter((p) => p.status === 'Accept').length,
                        },
                        averages: {
                            risk_score: Number(school?.risk_score ?? 0),
                        },
                    });
                    setAlerts({ alerts: [] });
                } else {
                    const [dashboardRes, alertsRes] = await Promise.all([
                        api.get('/dashboard'),
                        api.get('/planning/alerts'),
                    ]);
                    setStats(dashboardRes.data);
                    setAlerts(alertsRes.data || { alerts: [] });
                }
                setError(null);
            } catch (err) {
                setError(err.response?.data?.detail || 'Failed to load dashboard overview.');
                setStats(null);
                setAlerts({ alerts: [] });
            } finally {
                setLoading(false);
            }
        };
        fetchData();
    }, [isPrincipal]);

    useEffect(() => {
        if (!issueDrilldown.open) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                setIssueDrilldown({ open: false, loading: false, data: null, error: null, code: '' });
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [issueDrilldown.open]);

    const handleIssueClick = async (alert) => {
        if (isPrincipal) return;
        setIssueDrilldown({ open: true, loading: true, data: null, error: null, code: alert.code });
        try {
            const response = await api.get(`/planning/issue-schools/${encodeURIComponent(alert.code)}`);
            setIssueDrilldown({ open: true, loading: false, data: response.data, error: null, code: alert.code });
        } catch (err) {
            setIssueDrilldown({
                open: true,
                loading: false,
                data: null,
                error: err.response?.data?.detail || 'Failed to load schools for this issue.',
                code: alert.code,
            });
        }
    };

    const closeDrilldown = () => {
        setIssueDrilldown({ open: false, loading: false, data: null, error: null, code: '' });
    };

    if (loading) {
        return (
            <div className="animate-fade-in">
                <PageHeader
                    eyebrow={isPrincipal ? 'School Command' : 'Statewide Governance Telemetry'}
                    title="Overview"
                    subtitle={
                        isPrincipal
                            ? 'Your registered school UDISE+ baseline, compliance checklist, and priority risks.'
                            : 'Active intelligence and systemic health metrics.'
                    }
                />
                <SkeletonKpiGrid count={4} />
                <div className="split-grid">
                    <SkeletonPanel height={280} />
                    <SkeletonPanel height={280} />
                </div>
            </div>
        );
    }

    if (isPrincipal) {
        const schoolRisk = Number(schoolDetail?.risk_score ?? 0);
        const riskItems = Array.isArray(schoolDetail?.risk_items) ? schoolDetail.risk_items : [];
        const ptrVal = Number(schoolDetail?.ptr ?? 0);

        return (
            <div className="animate-fade-in">
                <PageHeader
                    eyebrow="Registered School Command"
                    title={schoolDetail?.school_name || 'School Overview'}
                    subtitle={
                        schoolDetail
                            ? `UDISE ${schoolDetail.pseudocode} • ${schoolDetail.school_level || 'primary'} level baseline and active risk diagnostics.`
                            : 'Your school infrastructure baseline and proposal telemetry.'
                    }
                    actions={
                        <Link to="/new-proposal" className="btn btn-primary">
                            <PlusCircle size={15} /> Submit Proposal
                        </Link>
                    }
                />

                {error && <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />}

                <div className="kpi-grid kpi-grid-4">
                    <KpiCard
                        label="Total Enrollment"
                        value={(schoolDetail?.total_students ?? 0).toLocaleString()}
                        icon={<Users size={16} />}
                        meta={`${schoolDetail?.total_boys ?? 0} Boys • ${schoolDetail?.total_girls ?? 0} Girls`}
                    />
                    <KpiCard
                        label="School Risk Score"
                        value={schoolRisk.toFixed(1)}
                        tone={schoolRisk >= 70 ? 'danger' : schoolRisk >= 35 ? 'warning' : 'success'}
                        icon={<Target size={16} />}
                        meta={`${schoolDetail?.risk_level || 'Assessed'} Risk Tier (0–100)`}
                    />
                    <KpiCard
                        label="Classrooms & Staff"
                        value={`${schoolDetail?.classrooms_total ?? 0} / ${schoolDetail?.total_tch ?? 0}`}
                        icon={<Building size={16} />}
                        meta={`PTR ${ptrVal.toFixed(1)}:1 • ${schoolDetail?.students_per_classroom ?? '-'} students/room`}
                    />
                    <KpiCard
                        label="Submitted Proposals"
                        value={(stats?.summary?.total_proposals ?? 0).toLocaleString()}
                        tone="success"
                        icon={<FileText size={16} />}
                        meta={`${stats?.summary?.approved ?? 0} Approved • ${stats?.summary?.validated ?? 0} Audited`}
                    />
                </div>

                {!schoolDetail ? (
                    <EmptyState
                        icon={<School size={24} />}
                        title="No School Baseline Linked"
                        description="Your account does not have an active school record linked in the UDISE+ database."
                    />
                ) : (
                    <div className="split-grid">
                        {/* Left: School Data & Facility Checklist */}
                        <div className="section-card">
                            <div className="section-header">
                                <div className="section-header-title">
                                    <School size={18} color="var(--accent-blue)" />
                                    <h2>School UDISE+ Data &amp; Facilities</h2>
                                </div>
                                <span className="badge badge-info tabular">UDISE {schoolDetail.pseudocode}</span>
                            </div>

                            <div className="stat-mini-grid" style={{ marginBottom: '1.25rem' }}>
                                <div className="glass-card" style={{ padding: '0.85rem 1rem' }}>
                                    <div className="kpi-label">School Level</div>
                                    <div style={{ fontWeight: 700, textTransform: 'capitalize', marginTop: '3px' }}>
                                        {schoolDetail.school_level || 'primary'}
                                    </div>
                                </div>
                                <div className="glass-card" style={{ padding: '0.85rem 1rem' }}>
                                    <div className="kpi-label">Teaching Staff</div>
                                    <div className="tabular" style={{ fontWeight: 700, marginTop: '3px' }}>
                                        {schoolDetail.total_tch ?? 0} ({schoolDetail.regular ?? 0} Reg / {schoolDetail.contract ?? 0} Contract)
                                    </div>
                                </div>
                                <div className="glass-card" style={{ padding: '0.85rem 1rem' }}>
                                    <div className="kpi-label">Classroom Condition</div>
                                    <div className="tabular" style={{ fontWeight: 700, marginTop: '3px' }}>
                                        {schoolDetail.classrooms_good ?? 0} Good / {schoolDetail.classrooms_total ?? 0} Total
                                    </div>
                                </div>
                                <div className="glass-card" style={{ padding: '0.85rem 1rem' }}>
                                    <div className="kpi-label">Infra Gap Count</div>
                                    <div className="tabular" style={{ fontWeight: 700, marginTop: '3px' }}>
                                        {schoolDetail.infrastructure_gap ?? 0} missing item(s)
                                    </div>
                                </div>
                            </div>

                            <div className="kpi-label" style={{ marginBottom: '0.6rem' }}>Mandatory &amp; Core Facilities</div>
                            <div className="facility-grid">
                                {FACILITY_ITEMS.map((item) => {
                                    const present = Number(schoolDetail[item.key] ?? 0) === 1;
                                    return (
                                        <div className="facility-pill" key={item.key}>
                                            <span>{item.label}</span>
                                            <span className={`badge ${present ? 'badge-success' : 'badge-danger'}`}>
                                                {present ? 'Present' : 'Missing'}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Right: Risk Items to Address */}
                        <div className="section-card">
                            <div className="section-header">
                                <div className="section-header-title">
                                    <ShieldAlert size={18} color="var(--status-rejected)" />
                                    <h2>Risks That Need Attention</h2>
                                </div>
                                <span className={`badge ${riskItems.length > 0 ? 'badge-danger' : 'badge-success'} tabular`}>
                                    {riskItems.length} Action Items
                                </span>
                            </div>

                            {riskItems.length === 0 ? (
                                <EmptyState
                                    icon={<CheckCircle size={24} />}
                                    title="All Core Baseline Norms Met"
                                    description="No immediate RTE infrastructure deficits or staffing breaches were flagged for your school."
                                />
                            ) : (
                                <div style={{ display: 'grid', gap: '0.75rem' }}>
                                    {riskItems.map((risk) => (
                                        <div
                                            key={risk.code}
                                            className={`risk-item-card ${
                                                risk.severity === 'critical' ? 'severity-critical' : 'severity-warning'
                                            }`}
                                        >
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                                <span style={{ fontWeight: 800, fontSize: '0.9rem', color: 'var(--text-primary)' }}>
                                                    {risk.title}
                                                </span>
                                                <span className={`badge ${risk.severity === 'critical' ? 'badge-danger' : 'badge-warning'}`}>
                                                    {risk.severity === 'critical' ? 'Critical' : 'Warning'}
                                                </span>
                                            </div>
                                            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                                                {risk.detail}
                                            </p>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.2rem' }}>
                                                <span className="badge badge-neutral">
                                                    Recommended: {risk.recommended_intervention}
                                                </span>
                                                <Link
                                                    to="/new-proposal"
                                                    style={{
                                                        fontSize: '0.78rem',
                                                        fontWeight: 700,
                                                        color: 'var(--accent-blue)',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        textDecoration: 'none',
                                                    }}
                                                >
                                                    Address via Proposal <ArrowRight size={13} />
                                                </Link>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        );
    }

    // Admin Overview
    const alertList = alerts?.alerts || [];
    const topRiskSchools = stats?.top_risk_schools || [];
    const avgRisk = Number(stats?.averages?.risk_score ?? 0);

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Statewide Governance Telemetry"
                title="Overview"
                subtitle="Live systemic risk telemetry, UDISE+ anomalies, and underwriting metrics."
                actions={
                    <span className="badge badge-success">
                        <TrendingUp size={12} /> Live UDISE+ Sync
                    </span>
                }
            />

            {error && <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />}

            <div className="kpi-grid kpi-grid-4">
                <KpiCard
                    label="Total Institutions"
                    value={(stats?.summary?.total_schools ?? 0).toLocaleString()}
                    icon={<School size={16} />}
                    meta={
                        <span style={{ color: 'var(--status-approved)', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                            <TrendingUp size={12} /> Synchronized
                        </span>
                    }
                />

                <KpiCard
                    label="Systemic Risk"
                    value={avgRisk.toFixed(1)}
                    tone={avgRisk >= 70 ? 'danger' : avgRisk >= 35 ? 'warning' : 'default'}
                    icon={<Target size={16} />}
                    meta="Average risk index (0–100)"
                />

                <KpiCard
                    label="Proposals"
                    value={(stats?.summary?.total_proposals ?? 0).toLocaleString()}
                    icon={<FileText size={16} />}
                    meta={`${stats?.summary?.validated ?? 0} AI-audited submissions`}
                />

                <KpiCard
                    label="AI Confidence"
                    value={`${(Number(stats?.averages?.confidence ?? 0) * 100).toFixed(1)}%`}
                    tone="success"
                    icon={<CheckCircle size={16} />}
                    meta="Mean validator certainty"
                />
            </div>

            <div className="split-grid">
                <div>
                    <div className="section-header">
                        <div className="section-header-title">
                            <Bell size={18} color="var(--accent-purple)" />
                            <h2>Active Alerts</h2>
                        </div>
                        {alertList.length > 0 && (
                            <span className="badge badge-neutral">{alertList.length} active</span>
                        )}
                    </div>

                    <div className="glass-panel" style={{ overflow: 'hidden' }}>
                        {alertList.length === 0 ? (
                            <EmptyState
                                icon={<ShieldAlert size={24} />}
                                title="No Critical Anomalies"
                                description="All monitored UDISE+ indicators and active submissions are within expected norm bands."
                            />
                        ) : (
                            <div>
                                {alertList.map((alert, i) => (
                                    <button
                                        type="button"
                                        key={alert.code || i}
                                        className="alert-drilldown-row"
                                        onClick={() => handleIssueClick(alert)}
                                    >
                                        <div
                                            className={`kpi-icon-box ${alert.type === 'CRITICAL' ? 'tone-danger' : 'tone-warning'}`}
                                            style={{ marginTop: '2px' }}
                                        >
                                            <AlertTriangle size={16} />
                                        </div>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.3rem' }}>
                                                <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-primary)' }}>{alert.code}</span>
                                                <span className={`badge ${alert.type === 'CRITICAL' ? 'badge-danger' : 'badge-warning'}`}>
                                                    {alert.type}
                                                </span>
                                            </div>
                                            <p style={{ color: 'var(--text-secondary)', fontSize: '0.86rem', margin: 0, lineHeight: 1.55 }}>
                                                {alert.message}
                                            </p>
                                            <div style={{ marginTop: '0.45rem', color: 'var(--accent-cyan)', fontSize: '0.75rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                Inspect affected schools <ChevronRight size={13} />
                                            </div>
                                        </div>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                <div>
                    <div className="section-header">
                        <div className="section-header-title">
                            <TrendingDown size={18} color="var(--status-rejected)" />
                            <h2>High Risk Targets</h2>
                        </div>
                        {topRiskSchools.length > 0 && (
                            <span className="badge badge-danger">Priority Watch</span>
                        )}
                    </div>

                    <div className="glass-panel" style={{ overflow: 'hidden' }}>
                        {topRiskSchools.length === 0 ? (
                            <EmptyState
                                icon={<School size={24} />}
                                title="No Risk Targets Listed"
                                description="No elevated-risk institutions were returned in this summary."
                            />
                        ) : (
                            topRiskSchools.map((s, i) => {
                                const score = Number(s.risk_score ?? 0);
                                const widthPct = Math.min(100, Math.max(0, score));
                                const toneColor = score >= 70 ? 'var(--status-rejected)' : score >= 35 ? 'var(--status-flagged)' : 'var(--accent-primary)';
                                return (
                                    <div
                                        key={s.pseudocode || i}
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            gap: '1rem',
                                            padding: '0.95rem 1.25rem',
                                            borderBottom: i === topRiskSchools.length - 1 ? 'none' : '1px solid var(--border-subtle)',
                                        }}
                                    >
                                        <div className="school-identity">
                                            <span className="school-identity-name">{s.school_name || `School ${s.pseudocode}`}</span>
                                            <span className="school-identity-code">UDISE {s.pseudocode}</span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexShrink: 0 }}>
                                            <div className="progress-track" style={{ width: '88px' }}>
                                                <div className="progress-fill" style={{ width: `${widthPct}%`, background: toneColor }} />
                                            </div>
                                            <span className="tabular" style={{ fontWeight: 800, color: toneColor, fontSize: '0.86rem', minWidth: '38px', textAlign: 'right' }}>
                                                {score.toFixed(1)}
                                            </span>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            </div>

            {/* Affected Schools Popup Modal */}
            {issueDrilldown.open && (
                <div
                    className="modal-overlay"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="drilldown-modal-title"
                    onClick={closeDrilldown}
                >
                    <div className="modal-dialog modal-dialog-lg" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header" style={{ paddingBottom: '0.9rem', borderBottom: '1px solid var(--border-subtle)' }}>
                            <div>
                                <span className="eyebrow">{issueDrilldown.data?.code || issueDrilldown.code}</span>
                                <h2 id="drilldown-modal-title" style={{ marginTop: '0.2rem' }}>
                                    {issueDrilldown.data?.title || 'Affected Institutions'}
                                </h2>
                                {issueDrilldown.data?.description && (
                                    <p style={{ margin: '0.35rem 0 0', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                                        {issueDrilldown.data.description}
                                    </p>
                                )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                {issueDrilldown.data && (
                                    <span className="badge badge-warning tabular">{issueDrilldown.data.count} Schools</span>
                                )}
                                <button
                                    type="button"
                                    className="icon-button"
                                    style={{ width: '32px', height: '32px' }}
                                    aria-label="Close popup"
                                    onClick={closeDrilldown}
                                >
                                    <X size={16} />
                                </button>
                            </div>
                        </div>

                        {issueDrilldown.loading ? (
                            <SkeletonTable rows={5} cols={4} />
                        ) : issueDrilldown.error ? (
                            <StatusBanner type="error" message={issueDrilldown.error} />
                        ) : (issueDrilldown.data?.schools || []).length === 0 ? (
                            <EmptyState
                                icon={<School size={22} />}
                                title="No Affected Schools Found"
                                description="No matching institutions were returned for this alert code."
                            />
                        ) : (
                            <div className="data-table-wrap" style={{ maxHeight: '55vh', overflow: 'auto', boxShadow: 'none' }}>
                                <table>
                                    <thead>
                                        <tr>
                                            <th>School Name</th>
                                            <th>UDISE Code</th>
                                            <th>Level</th>
                                            <th>PTR</th>
                                            <th>Risk Score</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {(issueDrilldown.data?.schools || []).map((school) => (
                                            <tr key={school.pseudocode}>
                                                <td style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{school.school_name}</td>
                                                <td className="tabular">{school.pseudocode}</td>
                                                <td style={{ textTransform: 'capitalize' }}>{school.school_level}</td>
                                                <td className="tabular">{school.ptr}</td>
                                                <td className="tabular" style={{ fontWeight: 700, color: 'var(--status-rejected)' }}>
                                                    {school.risk_score}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={closeDrilldown}>
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Dashboard;
