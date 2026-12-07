import React, { useEffect, useState } from 'react';
import { Target, AlertTriangle, Coins, ChevronRight, BarChart3, Info, PieChart } from 'lucide-react';
import api from '../api';
import {
    PageHeader,
    KpiCard,
    StatusBanner,
    EmptyState,
    SkeletonKpiGrid,
    SkeletonTable,
    SkeletonPanel,
} from '../components/UiPrimitives';

const StrategicPlanning = () => {
    const [gapData, setGapData] = useState(null);
    const [priorityList, setPriorityList] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [expandedSchool, setExpandedSchool] = useState(null);

    useEffect(() => {
        const fetchPlanningData = async () => {
            try {
                const [gapRes, priorityRes] = await Promise.all([
                    api.get('/planning/gap-analysis'),
                    api.get('/planning/prioritize?top_n=15'),
                ]);
                setGapData(gapRes.data);
                setPriorityList(priorityRes.data.top_priority || []);
            } catch (err) {
                setError(err.response?.data?.detail || 'Failed to load predictive planning data.');
            } finally {
                setLoading(false);
            }
        };
        fetchPlanningData();
    }, []);

    if (loading) {
        return (
            <div className="animate-fade-in">
                <PageHeader
                    eyebrow="Resource Optimization"
                    title="Strategic Planning"
                    subtitle="Data-driven resource allocation and statewide infrastructure gap analysis."
                />
                <SkeletonKpiGrid count={3} />
                <SkeletonPanel height={200} />
                <div style={{ marginTop: '1.5rem' }}>
                    <SkeletonTable rows={6} cols={5} />
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="animate-fade-in">
                <PageHeader
                    eyebrow="Resource Optimization"
                    title="Strategic Planning"
                    subtitle="Data-driven resource allocation and statewide infrastructure gap analysis."
                />
                <StatusBanner type="error" message={error} />
            </div>
        );
    }

    const totalSchools = gapData?.total_schools || 0;
    const totalEstimatedLakhs = ((gapData?.estimated_cost?.total_estimated ?? 0) / 100000).toFixed(1);
    const topGaps = gapData?.top_gaps || [];

    const riskBadgeClass = (level) => {
        if (level === 'High') return 'badge-danger';
        if (level === 'Medium') return 'badge-warning';
        return 'badge-success';
    };

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Statewide Resource Optimization"
                title="Strategic Planning"
                subtitle="Samagra Shiksha Schedule of Rates (SoR) fiscal estimates and prioritized school interventions."
            />

            {gapData && (
                <div className="kpi-grid kpi-grid-3">
                    <KpiCard
                        label="Estimated Fiscal Requirement"
                        value={`₹${totalEstimatedLakhs}L`}
                        tone="success"
                        icon={<Coins size={16} />}
                        meta="Based on Samagra Shiksha SoR norms"
                    />
                    <KpiCard
                        label="Classroom Demand"
                        value={(gapData.demand?.classrooms_needed ?? 0).toLocaleString()}
                        icon={<PieChart size={16} />}
                        meta="Units missing statewide"
                    />
                    <KpiCard
                        label="Critical Sanitation Gaps"
                        value={(gapData.demand?.schools_missing_girls_toilet ?? 0).toLocaleString()}
                        tone="danger"
                        icon={<AlertTriangle size={16} />}
                        meta="Schools lacking girls toilet facilities"
                    />
                </div>
            )}

            {/* Full-Width Demand Hierarchy Grid */}
            <section className="section-card" style={{ marginBottom: '1.5rem' }}>
                <div className="section-header">
                    <div className="section-header-title">
                        <BarChart3 size={18} color="var(--accent-blue)" />
                        <h2>Statewide Infrastructure Demand Hierarchy</h2>
                    </div>
                    <span className="badge badge-neutral tabular">{totalSchools.toLocaleString()} Schools Analyzed</span>
                </div>

                {topGaps.length === 0 ? (
                    <EmptyState
                        icon={<BarChart3 size={22} />}
                        title="No Infrastructure Gaps"
                        description="No deficit items were reported in the current baseline."
                    />
                ) : (
                    <div className="deficit-grid">
                        {topGaps.map((gap, i) => {
                            const pct = totalSchools > 0
                                ? Math.min(100, Math.max(0, (Number(gap.schools_affected ?? 0) / totalSchools) * 100))
                                : 0;
                            return (
                                <div className="deficit-card" key={gap.item}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem' }}>
                                        <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-primary)' }}>
                                            {gap.item}
                                        </span>
                                        <span className="badge badge-info tabular">{pct.toFixed(1)}%</span>
                                    </div>
                                    <div className="progress-track">
                                        <div
                                            className="progress-fill"
                                            style={{
                                                width: `${pct}%`,
                                                background: i === 0 ? 'var(--accent-primary)' : 'var(--accent-purple)',
                                            }}
                                        />
                                    </div>
                                    <div className="tabular" style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                                        {Number(gap.schools_affected ?? 0).toLocaleString()} Institutions
                                        {gap.units_needed !== undefined ? ` • ${Number(gap.units_needed).toLocaleString()} rooms needed` : ''}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                <div
                    style={{
                        marginTop: '1rem',
                        padding: '0.85rem 1rem',
                        borderRadius: 'var(--radius)',
                        background: 'var(--accent-primary-soft)',
                        border: '1px solid var(--accent-primary-border)',
                        color: 'var(--text-secondary)',
                        fontSize: '0.78rem',
                        lineHeight: 1.5,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem',
                    }}
                >
                    <Info size={15} color="var(--accent-blue)" style={{ flexShrink: 0 }} />
                    <span>Fiscal estimates are dynamically calibrated using Samagra Shiksha SoR ceilings and RTE priority weights.</span>
                </div>
            </section>

            {/* Full-Width Prioritized Interventions Table */}
            <section>
                <div className="section-header">
                    <div className="section-header-title">
                        <Target size={18} color="var(--accent-purple)" />
                        <h2>High Priority Interventions</h2>
                    </div>
                    <span className="badge badge-neutral">Top {priorityList.length} Schools</span>
                </div>

                {priorityList.length === 0 ? (
                    <EmptyState
                        icon={<Target size={24} />}
                        title="No Priority Schools Matched"
                        description="No high-priority interventions were returned under the current dataset baseline."
                    />
                ) : (
                    <div className="data-table-wrap">
                        <table>
                            <thead>
                                <tr>
                                    <th>Rank</th>
                                    <th>Institution</th>
                                    <th>Level</th>
                                    <th>PTR</th>
                                    <th>Urgency</th>
                                    <th>Risk Tier</th>
                                    <th style={{ textAlign: 'right' }}>Issues</th>
                                </tr>
                            </thead>
                            <tbody>
                                {priorityList.map((school, idx) => {
                                    const isExpanded = expandedSchool === school.pseudocode;
                                    const urgencyPct = Math.min(100, Math.max(0, Number(school.urgency_score ?? 0)));
                                    return (
                                        <React.Fragment key={school.pseudocode}>
                                            <tr>
                                                <td className="tabular" style={{ fontWeight: 800, color: 'var(--text-muted)' }}>
                                                    #{idx + 1}
                                                </td>
                                                <td>
                                                    <div className="school-identity">
                                                        <span className="school-identity-name">{school.school_name || `School ${school.pseudocode}`}</span>
                                                        <span className="school-identity-code">UDISE {school.pseudocode}</span>
                                                    </div>
                                                </td>
                                                <td style={{ textTransform: 'capitalize' }}>{school.school_level}</td>
                                                <td className="tabular">{school.ptr ?? '—'}</td>
                                                <td>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: '110px' }}>
                                                        <div className="progress-track" style={{ flex: 1 }}>
                                                            <div className="progress-fill" style={{ width: `${urgencyPct}%`, background: 'var(--accent-purple)' }} />
                                                        </div>
                                                        <span className="tabular" style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                                                            {school.urgency_score ?? 0}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td>
                                                    <span className={`badge ${riskBadgeClass(school.risk_level)}`}>
                                                        {school.risk_level || 'Low'}
                                                    </span>
                                                </td>
                                                <td style={{ textAlign: 'right' }}>
                                                    <button
                                                        type="button"
                                                        className={`row-icon-button ${isExpanded ? 'open' : ''}`}
                                                        style={{ marginLeft: 'auto' }}
                                                        onClick={() => setExpandedSchool(isExpanded ? null : school.pseudocode)}
                                                        aria-expanded={isExpanded}
                                                        aria-label={`Show urgency issues for ${school.school_name || school.pseudocode}`}
                                                    >
                                                        <ChevronRight size={14} />
                                                    </button>
                                                </td>
                                            </tr>
                                            {isExpanded && (
                                                <tr className="priority-detail-row">
                                                    <td colSpan="7">
                                                        <div className="priority-detail-panel">
                                                            <div>
                                                                <span className="eyebrow">Urgency Issues To Clear</span>
                                                                <div className="issue-chip-list">
                                                                    {(school.missing_items?.length ? school.missing_items : ['No missing infrastructure items reported']).map((item) => (
                                                                        <span className="issue-chip" key={item}>{item}</span>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                            <div className="priority-metrics tabular">
                                                                <span>PTR {school.ptr}</span>
                                                                <span>{school.ptr_status}</span>
                                                                <span>{school.students_per_room} students/room</span>
                                                                <span>Priority {school.priority_score}</span>
                                                            </div>
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>
        </div>
    );
};

export default StrategicPlanning;
