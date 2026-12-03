const calculateHours = (timeIn, timeOut) => {
    const start = new Date(`1970-01-01T${timeIn}`);
    const end = new Date(`1970-01-01T${timeOut}`);
    let diff = (end - start) / (1000 * 60 * 60);
    if (diff <= 0) diff += 24;
    return diff;
};

const getAdjustedDate = (date) => {
    if (!date) return "";
    const dateObj = new Date(date);
    if (isNaN(dateObj.getTime())) return "";
    const adjusted = new Date(dateObj.getTime() - dateObj.getTimezoneOffset() * 60000);
    return adjusted.toISOString().split("T")[0];
};

export const findRate = (clientRates, clientId, occupation) => {
    const tsClientId = clientId?.toString().trim().toUpperCase();
    const tsOccupationRaw = occupation?.toString().trim() || "";
    const tsOccupation = tsOccupationRaw.endsWith("2.0") ? tsOccupationRaw.slice(0, -3) : tsOccupationRaw;

    let rate = clientRates.find(
        (r) =>
            r.client_id?.toString().trim().toUpperCase() === tsClientId &&
            r.occupation?.toString().trim().toUpperCase() === tsOccupation.toUpperCase()
    );

    if (!rate) {
        const clientRatesList = clientRates.filter(r => r.client_id?.toString().trim().toUpperCase() === tsClientId);
        rate = clientRatesList.find((r) => r.lookup?.toString().trim().toUpperCase() === tsOccupation.toUpperCase());
    }

    if (!rate) {
        return null;
    }

    return rate;
};

const getDayOfWeek = (dateStr) => {
    const date = new Date(dateStr);
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return days[date.getDay()];
};

const getWeekKey = (dateStr) => {
    const d = new Date(dateStr);
    const dayNum = d.getDay() || 7;
    d.setDate(d.getDate() + 4 - dayNum);
    const yearStart = new Date(d.getFullYear(), 0, 1);
    const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
    return `${d.getFullYear()}-W${weekNo.toString().padStart(2, "0")}`;
};

const getWeekStart = (dateStr) => {
    if (!dateStr) return "";
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return "";
    const day = d.getDay();
    const diff = day === 0 ? 6 : day - 1;
    d.setDate(d.getDate() - diff);
    return d.toISOString().split("T")[0];
};

const isPublicHoliday = (dateStr, publicHolidays) => {
    if (!publicHolidays || !publicHolidays.length) return false;
    return publicHolidays.some((ph) => ph === dateStr);
};

export const calculateSemiWeeklySummary = (semiTimesheets, clientRates, employees, publicHolidays = [], weeklyHours = 45) => {
    const regularTimesheets = semiTimesheets.filter((ts) => ts.semi_weekly_hours !== "n/s");
    const nightShiftTimesheets = semiTimesheets.filter((ts) => ts.semi_weekly_hours === "n/s");

    const groups = {};

    const getLunch = (ts, rate) => {
        return ts.actual_lunch_hours !== null &&
            ts.actual_lunch_hours !== undefined &&
            ts.actual_lunch_hours !== ""
            ? parseFloat(ts.actual_lunch_hours)
            : parseFloat(rate?.deduct_lunch_hour) || 0;
    };

    const getNetHours = (ts, rate) => {
        let totalHours = 0;
        if (ts.total_hours != null) {
            totalHours = parseFloat(ts.total_hours) || 0;
        } else {
            totalHours = calculateHours(ts.start_time, ts.end_time);
        }
        return totalHours - getLunch(ts, rate);
    };

    regularTimesheets.forEach((ts) => {
        const rate = findRate(clientRates, ts.client_id, ts.occupation);
        const empNo = ts.co_number;
        const weekKey = getWeekKey(ts.timesheet_date);
        const txCode = (ts.transaction_code || "").toString().trim();
        const key = `${empNo}-${weekKey}-${ts.client_id}-${ts.occupation}-${txCode}`;

        if (!groups[key]) {
            const employee = employees.find(
                (emp) => emp.co_number?.toString().trim() === empNo?.toString().trim()
            );
            groups[key] = {
                co_number: empNo,
                employeeName: employee?.full_name || "Unknown",
                weekKey,
                weekStart: getWeekStart(ts.timesheet_date),
                client_id: ts.client_id,
                occupation: ts.occupation,
                rate,
                transactionCode: txCode,
                totalNetHours: 0,
                hasPublicHoliday: false,
                hasSaturday: false,
                daysWorked: 0,
                timesheets: [],
            };
        } else if (ts.transaction_code) {
            groups[key].transactionCode = txCode;
        }

        const g = groups[key];
        g.totalNetHours += getNetHours(ts, rate);
        g.daysWorked += 1;
        g.timesheets.push(ts);
        if (getDayOfWeek(ts.timesheet_date) === "Sat") g.hasSaturday = true;
        if (isPublicHoliday(ts.timesheet_date, publicHolidays))
            g.hasPublicHoliday = true;
    });

    const regularSummaries = Object.values(groups)
        .map((g) => {
            const normalTimeRate = g.timesheets?.some((ts) => ts.shift_type === "Ad-Hoc" || ts.shift_type === "Adhoc")
                ? parseFloat(g.rate?.sub_total_a) || 0
                : parseFloat(g.rate?.nt_hourly_rate) || 0;
            const otRate = parseFloat(g.rate?.ot_1_5_rate) || 0;
            const dtRate = parseFloat(g.rate?.ot_2_0_rate) || 0;

            let normalTime = 0;
            let overTime = 0;
            let doubleTime = 0;

            const txCode = parseInt(g.transactionCode, 10);

            if (txCode === 1921 || txCode === 1922) {
                doubleTime = g.totalNetHours;
            } else if (txCode === 1920) {
                overTime = g.totalNetHours;
            } else {
                if (g.hasPublicHoliday && g.totalNetHours > weeklyHours) {
                    normalTime = g.totalNetHours;
                } else {
                    normalTime = Math.min(g.totalNetHours, weeklyHours);
                    overTime = Math.max(0, g.totalNetHours - weeklyHours);
                }
            }

            return {
                ...g,
                normalTime: parseFloat(normalTime.toFixed(2)),
                overTime: parseFloat(overTime.toFixed(2)),
                doubleTime: parseFloat(doubleTime.toFixed(2)),
                totalHours: parseFloat(g.totalNetHours.toFixed(2)),
                normalTimePay: parseFloat((normalTime * normalTimeRate).toFixed(2)),
                overTimePay: parseFloat((overTime * otRate).toFixed(2)),
                doubleTimePay: parseFloat((doubleTime * dtRate).toFixed(2)),
                rate: normalTimeRate,
                otRate,
                dtRate,
            };
        })
        .sort((a, b) =>
            a.co_number.localeCompare(b.co_number) || a.weekKey.localeCompare(b.weekKey) || a.transactionCode.localeCompare(b.transactionCode)
        );

    const nightShiftGroups = {};

    nightShiftTimesheets.forEach((ts) => {
        const rate = findRate(clientRates, ts.client_id, ts.occupation);
        const empNo = ts.co_number;
        const weekKey = getWeekKey(ts.timesheet_date);
        const txCode = (ts.transaction_code || "").toString().trim();
        const key = `${empNo}-${weekKey}-${ts.client_id}-${ts.occupation}-${txCode}`;

        if (!nightShiftGroups[key]) {
            const employee = employees.find(
                (emp) => emp.co_number?.toString().trim() === empNo?.toString().trim()
            );
            nightShiftGroups[key] = {
                co_number: empNo,
                employeeName: employee?.full_name || "Unknown",
                weekKey,
                weekStart: getWeekStart(ts.timesheet_date),
                client_id: ts.client_id,
                occupation: ts.occupation,
                rate,
                transactionCode: txCode,
                totalNetHours: 0,
                hasPublicHoliday: false,
                hasSaturday: false,
                daysWorked: 0,
                timesheets: [],
            };
        }

        const g = nightShiftGroups[key];
        const totalHours = ts.total_hours != null ? parseFloat(ts.total_hours) : calculateHours(ts.start_time, ts.end_time);
        g.totalNetHours += totalHours;
        g.daysWorked += 1;
        g.timesheets.push(ts);
        if (getDayOfWeek(ts.timesheet_date) === "Sat") g.hasSaturday = true;
        if (isPublicHoliday(ts.timesheet_date, publicHolidays))
            g.hasPublicHoliday = true;
    });

    const nightShiftSummaries = Object.values(nightShiftGroups).map((g) => {
        const normalTimeRate = g.timesheets?.some((ts) => ts.shift_type === "Ad-Hoc" || ts.shift_type === "Adhoc")
            ? parseFloat(g.rate?.sub_total_a) || 0
            : parseFloat(g.rate?.nt_hourly_rate) || 0;
        const otRate = parseFloat(g.rate?.ot_1_5_rate) || 0;
        const dtRate = parseFloat(g.rate?.ot_2_0_rate) || 0;

        let normalTime = 0;
        let overTime = 0;
        let doubleTime = 0;

        const txCode = parseInt(g.transactionCode, 10);

        if (txCode === 1921 || txCode === 1922) {
            doubleTime = g.totalNetHours;
        } else if (txCode === 1920) {
            overTime = g.totalNetHours;
        } else {
            normalTime = g.totalNetHours;
        }

        return {
            ...g,
            normalTime: parseFloat(normalTime.toFixed(2)),
            overTime: parseFloat(overTime.toFixed(2)),
            doubleTime: parseFloat(doubleTime.toFixed(2)),
            totalHours: parseFloat(g.totalNetHours.toFixed(2)),
            normalTimePay: parseFloat((normalTime * normalTimeRate).toFixed(2)),
            overTimePay: parseFloat((overTime * otRate).toFixed(2)),
            doubleTimePay: parseFloat((doubleTime * dtRate).toFixed(2)),
            rate: normalTimeRate,
            otRate,
            dtRate,
        };
    });

    return [...regularSummaries, ...nightShiftSummaries].sort((a, b) =>
        a.co_number.localeCompare(b.co_number) || a.weekKey.localeCompare(b.weekKey) || a.transactionCode.localeCompare(b.transactionCode)
    );
};

const buildBatchExportRow = (timesheet, transactionCode, qtyHrs, rate, amount, shiftType) => {
    const adjustedDate = getAdjustedDate(new Date(timesheet.timesheet_date));
    const day = parseInt(adjustedDate.split("-")[2], 10);
    const jobCode = day.toString().padStart(2, "0");
    return {
        co_number: timesheet.co_number,
        transactionCode,
        jobCode,
        costCentre: timesheet.client_id,
        qtyHrs: qtyHrs.toFixed(2),
        rate: rate.toFixed(2),
        amount: amount.toFixed(2),
        override: "N",
        shiftType,
    };
};

export const calculateBatchExportRow = (timesheet, clientRates) => {
    if (timesheet.shift_type === "Task") {
        const units = parseFloat(timesheet.units) || 0;
        const taskRate = parseFloat(timesheet.rate) || 0;
        const txCode = parseInt(timesheet.transaction_code, 10);
        if (txCode === 1921 || txCode === 1922) {
            return buildBatchExportRow(timesheet, timesheet.transaction_code, units, taskRate, units * taskRate, timesheet.shift_type);
        } else if (txCode === 1920) {
            return buildBatchExportRow(timesheet, "1920", units, taskRate, units * taskRate, timesheet.shift_type);
        }
        return buildBatchExportRow(timesheet, timesheet.transaction_code, units, taskRate, units * taskRate, timesheet.shift_type);
    }

    const rate = findRate(clientRates, timesheet.client_id, timesheet.occupation);

    const txCode = parseInt(timesheet.transaction_code, 10);
    const isBiometric = timesheet.total_hours != null;
    const isAdHoc = timesheet.shift_type === "Ad-Hoc" || timesheet.shift_type === "Adhoc";
    const effectiveTxCode = timesheet.transaction_code || rate?.transaction_code || "";

    if (isBiometric && !["Task", "Semi", "Ad-Hoc", "Adhoc"].includes((timesheet.shift_type || "").trim())) {
        return buildBatchExportRow(timesheet, effectiveTxCode, 0, 0, 0, timesheet.shift_type || '');
    }

    if (isBiometric) {
        const biometricHours = parseFloat(timesheet.total_hours) || 0;
        const lunchDeduction =
            timesheet.actual_lunch_hours !== null &&
            timesheet.actual_lunch_hours !== undefined &&
            timesheet.actual_lunch_hours !== ""
                ? parseFloat(timesheet.actual_lunch_hours)
                : 0;
        const netHours = biometricHours - lunchDeduction;

        if (txCode === 1921 || txCode === 1922) {
            const dtRate = parseFloat(rate?.ot_2_0_rate) || 0;
            return buildBatchExportRow(timesheet, effectiveTxCode, netHours, dtRate, netHours * dtRate, timesheet.shift_type);
        } else if (txCode === 1920) {
            const otRate = parseFloat(rate?.ot_1_5_rate) || 0;
            return buildBatchExportRow(timesheet, "1920", netHours, otRate, netHours * otRate, timesheet.shift_type);
        } else {
            const ntRate = isAdHoc ? parseFloat(rate?.sub_total_a) || 0 : parseFloat(rate?.nt_hourly_rate) || 0;
            return buildBatchExportRow(timesheet, effectiveTxCode, netHours, ntRate, netHours * ntRate, timesheet.shift_type);
        }
    }

    if (!isBiometric && !["Task", "Semi", "Ad-Hoc", "Adhoc"].includes((timesheet.shift_type || "").trim())) {
        return buildBatchExportRow(timesheet, effectiveTxCode, 0, 0, 0, timesheet.shift_type || '');
    }

    const totalHours = calculateHours(timesheet.start_time, timesheet.end_time);
    let normalTime = 0;
    let overTimeHours = 0;
    let doubleTimeHours = 0;

    const getLunch = () =>
        timesheet.actual_lunch_hours !== null &&
        timesheet.actual_lunch_hours !== undefined &&
        timesheet.actual_lunch_hours !== ""
            ? parseFloat(timesheet.actual_lunch_hours)
            : parseFloat(rate?.deduct_lunch_hour) || 0;

    if (timesheet.isDoubleShift) {
        normalTime = totalHours - getLunch();
    } else {
        if (txCode === 1921 || txCode === 1922) {
            doubleTimeHours = totalHours - getLunch();
        } else if (txCode === 1920) {
            overTimeHours = totalHours - getLunch();
        } else {
            const netHours = totalHours - getLunch();
            normalTime = Math.min(netHours, parseFloat(rate?.hrs_pd) || 8);
            overTimeHours = Math.max(0, netHours - (parseFloat(rate?.hrs_pd) || 8));
        }
    }

    const ntRate = isAdHoc ? parseFloat(rate?.sub_total_a) || 0 : parseFloat(rate?.nt_hourly_rate) || 0;
    const otRate = parseFloat(rate?.ot_1_5_rate) || 0;
    const dtRate = parseFloat(rate?.ot_2_0_rate) || 0;

        const rows = [];
        if (normalTime > 0) {
            rows.push(buildBatchExportRow(timesheet, effectiveTxCode, normalTime, ntRate, normalTime * ntRate, timesheet.shift_type));
        }
        if (overTimeHours > 0) {
            rows.push(buildBatchExportRow(timesheet, "1920", overTimeHours, otRate, overTimeHours * otRate, timesheet.shift_type));
        }
        if (doubleTimeHours > 0) {
            rows.push(buildBatchExportRow(timesheet, effectiveTxCode, doubleTimeHours, dtRate, doubleTimeHours * dtRate, timesheet.shift_type));
        }
        return rows.length === 1 ? rows[0] : rows;
}

export const calculateBatchExportData = (timesheets, clientRates, employees = [], publicHolidays = []) => {
    const semiTimesheets = timesheets.filter((ts) => ts.shift_type === "Semi");
    const nonSemiTimesheets = timesheets.filter((ts) => ts.shift_type !== "Semi");

    // Group semis by their selected weekly cap (38.75 / 40 / 45 / n/s) so each
    // timesheet is capped with the hours chosen in the timesheet modal.
    const semiGroups = semiTimesheets.reduce((acc, ts) => {
        const key = (ts.semi_weekly_hours ?? "").toString().trim() || "45";
        if (!acc[key]) acc[key] = [];
        acc[key].push(ts);
        return acc;
    }, {});

    const semiSummaries = Object.entries(semiGroups)
        .flatMap(([weeklyHoursStr, groupTimesheets]) => {
            const weeklyHours = parseFloat(weeklyHoursStr) || 45;
            return calculateSemiWeeklySummary(groupTimesheets, clientRates, employees, publicHolidays, weeklyHours);
        })
        .sort((a, b) =>
            String(a.co_number).localeCompare(String(b.co_number)) ||
            a.weekKey.localeCompare(b.weekKey) ||
            a.transactionCode.localeCompare(b.transactionCode)
        );

    const semiRows = semiSummaries.flatMap((summary) => {
        const d = new Date(summary.weekStart);
        const jobCode = d.getDate().toString().padStart(2, "0");
        const rows = [];
        if (summary.normalTime > 0) {
            rows.push({
                co_number: summary.co_number,
                transactionCode: summary.transactionCode || "",
                jobCode,
                costCentre: summary.client_id,
                qtyHrs: summary.normalTime.toFixed(2),
                rate: summary.rate.toFixed(2),
                amount: summary.normalTimePay.toFixed(2),
                override: "N",
                shiftType: "Semi",
                weekStart: summary.weekStart,
                employeeName: summary.employeeName,
                occupation: summary.occupation,
            });
        }
        if (summary.overTime > 0) {
            rows.push({
                co_number: summary.co_number,
                transactionCode: "1920",
                jobCode,
                costCentre: summary.client_id,
                qtyHrs: summary.overTime.toFixed(2),
                rate: summary.otRate.toFixed(2),
                amount: summary.overTimePay.toFixed(2),
                override: "N",
                shiftType: "Semi",
                weekStart: summary.weekStart,
                employeeName: summary.employeeName,
                occupation: summary.occupation,
            });
        }
        if (summary.doubleTime > 0) {
            rows.push({
                co_number: summary.co_number,
                transactionCode: summary.transactionCode || "",
                jobCode,
                costCentre: summary.client_id,
                qtyHrs: summary.doubleTime.toFixed(2),
                rate: summary.dtRate.toFixed(2),
                amount: summary.doubleTimePay.toFixed(2),
                override: "N",
                shiftType: "Semi",
                weekStart: summary.weekStart,
                employeeName: summary.employeeName,
                occupation: summary.occupation,
            });
        }
        return rows;
    });

    const nonSemiRows = nonSemiTimesheets.flatMap((timesheet) => {
        const row = calculateBatchExportRow(timesheet, clientRates);
        if (!row) return [];
        return Array.isArray(row) ? row : [row];
    });

    return [...semiRows, ...nonSemiRows];
};

export const calculateTimesheetRow = (timesheet, clientRates, employees) => {
    const rate = findRate(clientRates, timesheet.client_id, timesheet.occupation);

    let totalHours = 0;
    let ntHrs = 0;
    let otHrs = 0;
    let dtHrs = 0;
    let ntPay = 0;
    let otPay = 0;
    let dtPay = 0;

    const isBiometric = timesheet.total_hours != null;
    const txCode = parseInt(timesheet.transaction_code, 10);
    const isAdHoc = timesheet.shift_type === "Ad-Hoc" || timesheet.shift_type === "Adhoc";

    if (timesheet.shift_type === "Task") {
        const totalUnits = parseFloat(timesheet.units) || 0;
        const taskTxCode = parseInt(timesheet.transaction_code, 10);
        if (taskTxCode === 1921 || taskTxCode === 1922) {
            dtHrs = totalUnits;
            dtPay = totalUnits * (parseFloat(timesheet.rate) || 0);
        } else if (taskTxCode === 1920) {
            otHrs = totalUnits;
            otPay = totalUnits * (parseFloat(timesheet.rate) || 0);
        } else {
            ntHrs = totalUnits;
            ntPay = totalUnits * (parseFloat(timesheet.rate) || 0);
        }
    } else if (isBiometric && ["Semi", "Ad-Hoc", "Adhoc"].includes((timesheet.shift_type || "").trim())) {
        totalHours = parseFloat(timesheet.total_hours) || 0;
        const lunchDeduction =
            timesheet.actual_lunch_hours !== null &&
            timesheet.actual_lunch_hours !== undefined &&
            timesheet.actual_lunch_hours !== ""
                ? parseFloat(timesheet.actual_lunch_hours)
                : 0;
        const netHours = totalHours - lunchDeduction;

        if (txCode === 1921 || txCode === 1922) {
            dtHrs = netHours;
            dtPay = netHours * (parseFloat(rate?.ot_2_0_rate) || 0);
        } else if (txCode === 1920) {
            otHrs = netHours;
            otPay = netHours * (parseFloat(rate?.ot_1_5_rate) || 0);
        } else {
            const ntRate = isAdHoc ? parseFloat(rate?.sub_total_a) || 0 : parseFloat(rate?.nt_hourly_rate) || 0;
            ntHrs = netHours;
            ntPay = netHours * ntRate;
        }
    } else if (["Semi", "Ad-Hoc", "Adhoc"].includes((timesheet.shift_type || "").trim())) {
        totalHours = calculateHours(timesheet.start_time, timesheet.end_time);
        const getLunch = () =>
            timesheet.actual_lunch_hours !== null &&
            timesheet.actual_lunch_hours !== undefined &&
            timesheet.actual_lunch_hours !== ""
                ? parseFloat(timesheet.actual_lunch_hours)
                : parseFloat(rate?.deduct_lunch_hour) || 0;

        if (timesheet.isDoubleShift) {
            const netHours = totalHours - getLunch();
            ntHrs = netHours;
            const ntRate = isAdHoc ? parseFloat(rate?.sub_total_a) || 0 : parseFloat(rate?.nt_hourly_rate) || 0;
            ntPay = netHours * ntRate;
        } else {
            if (txCode === 1921 || txCode === 1922) {
                const netHours = totalHours - getLunch();
                dtHrs = netHours;
                dtPay = dtHrs * (parseFloat(rate?.ot_2_0_rate) || 0);
            } else if (txCode === 1920) {
                const netHours = totalHours - getLunch();
                otHrs = netHours;
                otPay = otHrs * (parseFloat(rate?.ot_1_5_rate) || 0);
            } else {
                const netHours = totalHours - getLunch();
                if (isAdHoc) {
                    ntHrs = Math.min(netHours, parseFloat(rate?.hrs_pd) || 8);
                    otHrs = Math.max(0, netHours - (parseFloat(rate?.hrs_pd) || 8));
                    ntPay = ntHrs * (parseFloat(rate?.sub_total_a) || 0);
                    otPay = otHrs * (parseFloat(rate?.ot_1_5_rate) || 0);
                } else {
                    ntHrs = Math.min(netHours, parseFloat(rate?.hrs_pd) || 8);
                    otHrs = Math.max(0, netHours - (parseFloat(rate?.hrs_pd) || 8));
                    ntPay = ntHrs * (parseFloat(rate?.nt_hourly_rate) || 0);
                    otPay = otHrs * (parseFloat(rate?.ot_1_5_rate) || 0);
                }
            }
        }
    }

    const employee = employees.find((emp) => emp.co_number?.toString().trim() === timesheet.co_number?.toString().trim());
    const employeeName = employee ? employee.full_name : "Unknown";

    return {
        id: timesheet.id,
        timesheetNo: timesheet.timesheet_number || "",
        date: timesheet.timesheet_date || "",
        clientId: timesheet.client_id || "",
        clientName: timesheet.client_name || "",
        empNo: timesheet.co_number || "",
        txCode: timesheet.transaction_code || "",
        shiftType: timesheet.shift_type || "",
        start: timesheet.start_time || "",
        end: timesheet.end_time || "",
        totalHrs: totalHours,
        ntHrs: ntHrs,
        otHrs: otHrs,
        dtHrs: dtHrs,
        ntPay: ntPay,
        otPay: otPay,
        dtPay: dtPay,
        employeeName,
    };
};

export const calculateEmployeeData = (timesheets, clientRates, employees) => {
    return timesheets
        .map((timesheet) => {
            const rate = findRate(clientRates, timesheet.client_id, timesheet.occupation);

            let normalTime = 0;
            let overTimeHours = 0;
            let normalTimePay = 0;
            let overTimePay = 0;
            let doubleTimeHours = 0;
            let doubleTimePay = 0;

            const isBiometric = timesheet.total_hours != null;
            const txCode = parseInt(timesheet.transaction_code, 10);
            const isAdHoc = timesheet.shift_type === "Ad-Hoc" || timesheet.shift_type === "Adhoc";

            if (timesheet.shift_type === "Task") {
                const totalUnits = parseFloat(timesheet.units) || 0;
                const txCode = parseInt(timesheet.transaction_code, 10);
                if (txCode === 1921 || txCode === 1922) {
                    doubleTimeHours = totalUnits;
                    doubleTimePay = totalUnits * (parseFloat(timesheet.rate) || 0);
                } else if (txCode === 1920) {
                    overTimeHours = totalUnits;
                    overTimePay = totalUnits * (parseFloat(timesheet.rate) || 0);
                } else {
                    normalTime = totalUnits;
                    normalTimePay = normalTime * (parseFloat(timesheet.rate) || 0);
                }
            } else if (isBiometric) {
                const biometricHours = parseFloat(timesheet.total_hours) || 0;
                const lunchDeduction =
                    timesheet.actual_lunch_hours !== null &&
                    timesheet.actual_lunch_hours !== undefined &&
                    timesheet.actual_lunch_hours !== ""
                        ? parseFloat(timesheet.actual_lunch_hours)
                        : 0;
                const netHours = biometricHours - lunchDeduction;

                if (txCode === 1921 || txCode === 1922) {
                    doubleTimeHours = netHours;
                    doubleTimePay = doubleTimeHours * (parseFloat(rate?.ot_2_0_rate) || 0);
                } else if (txCode === 1920) {
                    overTimeHours = netHours;
                    overTimePay = overTimeHours * (parseFloat(rate?.ot_1_5_rate) || 0);
                } else {
                    if (isAdHoc) {
                        normalTime = Math.min(netHours, parseFloat(rate?.hrs_pd) || 8);
                        overTimeHours = Math.max(0, netHours - (parseFloat(rate?.hrs_pd) || 8));
                        normalTimePay = normalTime * (parseFloat(rate?.sub_total_a) || 0);
                        overTimePay = overTimeHours * (parseFloat(rate?.ot_1_5_rate) || 0);
                    } else {
                        normalTime = biometricHours;
                        normalTimePay = biometricHours * (parseFloat(rate?.nt_hourly_rate) || 0);
                    }
                }
            } else if (["Semi", "Ad-Hoc", "Adhoc"].includes((timesheet.shift_type || "").trim())) {
                const totalHours = calculateHours(timesheet.start_time, timesheet.end_time);
                const getLunch = () =>
                    timesheet.actual_lunch_hours !== null &&
                    timesheet.actual_lunch_hours !== undefined &&
                    timesheet.actual_lunch_hours !== ""
                        ? parseFloat(timesheet.actual_lunch_hours)
                        : parseFloat(rate?.deduct_lunch_hour) || 0;

                if (timesheet.isDoubleShift) {
                    const netHours = totalHours - getLunch();
                    normalTime = netHours;
                    normalTimePay = netHours * (isAdHoc ? parseFloat(rate?.sub_total_a) || 0 : parseFloat(rate?.nt_hourly_rate) || 0);
                } else {
                    if (txCode === 1921 || txCode === 1922) {
                        const netHours = totalHours - getLunch();
                        doubleTimeHours = netHours;
                        doubleTimePay = netHours * (parseFloat(rate?.ot_2_0_rate) || 0);
                    } else if (txCode === 1920) {
                        const netHours = totalHours - getLunch();
                        overTimeHours = netHours;
                        overTimePay = netHours * (parseFloat(rate?.ot_1_5_rate) || 0);
                    } else {
                        const isNightShiftSemi = timesheet.shift_type === "Semi" && timesheet.semi_weekly_hours === "n/s";
                        const netHours = isNightShiftSemi ? totalHours : (totalHours - getLunch());
                        if (isAdHoc) {
                            normalTime = Math.min(netHours, parseFloat(rate?.hrs_pd) || 8);
                            overTimeHours = Math.max(0, netHours - (parseFloat(rate?.hrs_pd) || 8));
                            normalTimePay = normalTime * (parseFloat(rate?.sub_total_a) || 0);
                            overTimePay = overTimeHours * (parseFloat(rate?.ot_1_5_rate) || 0);
                        } else {
                            normalTime = isNightShiftSemi ? netHours : Math.min(netHours, parseFloat(rate?.hrs_pd) || 8);
                            overTimeHours = isNightShiftSemi ? 0 : Math.max(0, netHours - (parseFloat(rate?.hrs_pd) || 8));
                            normalTimePay = normalTime * (parseFloat(rate?.nt_hourly_rate) || 0);
                            overTimePay = overTimeHours * (parseFloat(rate?.ot_1_5_rate) || 0);
                        }
                    }
                }
            }

            const employee = employees.find((emp) => emp.co_number?.toString().trim() === timesheet.co_number?.toString().trim());
            const employeeName = employee ? employee.full_name : "Unknown";

            return {
                ts_number: timesheet.timesheet_number,
                date: timesheet.timesheet_date,
                co_number: timesheet.co_number,
                employeeName,
                normalTime: timesheet.shift_type === "Task" ? `${normalTime.toFixed(0)} units` : normalTime.toFixed(2),
                overTimeHours: Math.max(0, overTimeHours).toFixed(2),
                doubleTimeHours: doubleTimeHours.toFixed(2),
                normalTimePay: normalTimePay.toFixed(2),
                overTimePay: overTimePay.toFixed(2),
                doubleTimePay: doubleTimePay.toFixed(2),
            };
        })
        .filter(Boolean);
};
