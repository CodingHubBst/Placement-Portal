/**
 * Single description of how app records map to Postgres.
 * Only tables and fields listed here can ever be read or written by the API.
 * 'json' fields are stored as jsonb; everything else uses the column's own type.
 */
export interface TableSpec {
  table: string;
  /** Fields that identify a record. */
  key: string[];
  fields: Record<string, 'value' | 'json'>;
}

const values = (names: string): Record<string, 'value'> =>
  Object.fromEntries(names.trim().split(/\s+/).map((n) => [n, 'value' as const]));

// Order matters: parents are written before children.
export const TABLES = {
  students: {
    table: 'students',
    key: ['id'],
    fields: values(`id sapId name email phone branch batchYear cgpa activeBacklogs historicalBacklogs
      tenthPercent twelfthPercent status placedTier placedCompanyId placedCompanyName placedCtc
      debarredReason avatar`),
  },
  companies: {
    table: 'companies',
    key: ['id'],
    fields: {
      ...values(`id name logo category industry description ctcTotal bondDetails status
        eligibleStudentsCount activeDrivesCount pastYearHired recruiterFeedback totalStudentsSat offersGivenCount`),
      ctcBreakup: 'json',
      hrContact: 'json',
    },
  },
  drives: {
    table: 'drives',
    key: ['id'],
    fields: {
      ...values('id companyId companyName academicYear jobRole ctc tier status'),
      eligibilityCriteria: 'json',
    },
  },
  rounds: {
    table: 'rounds',
    key: ['id'],
    fields: {
      ...values(`id driveId companyId companyName roundNumber name type mode date startTime endTime venue
        capacity qrToken qrExpiresAt geoFenceEnabled geoRadius status sprsNeeded totalShortlisted attendedCount absentCount`),
      assignedSprIds: 'json',
      venueLocations: 'json',
      allowedNetworks: 'json',
    },
  },
  roundStudents: {
    table: 'round_students',
    key: ['roundId', 'sapId'],
    fields: values(`roundId studentId sapId studentName email phone branch shortlistStatus attendanceStatus
      attendanceTime markedBy panelNumber scanToken blockedNetwork`),
  },
  sprs: {
    table: 'sprs',
    key: ['id'],
    fields: {
      ...values('id studentId sapId name email phone branch totalDuties usedInCurrentCycle avatar'),
      unavailabilities: 'json',
    },
  },
  sprCycles: {
    table: 'spr_cycle',
    key: ['key'],
    fields: values('key id startedAt totalSprsInPool usedSprCount status'),
  },
  dutyAssignments: {
    table: 'duty_assignments',
    key: ['id'],
    fields: values('id roundId sprId sprName companyName roundName date timeWindow venue role status assignedAt cycleId'),
  },
  offers: {
    table: 'offers',
    key: ['id'],
    fields: values('id studentId sapId studentName companyId companyName driveId ctc tier offerType offerDate status'),
  },
  auditLogs: {
    table: 'audit_logs',
    key: ['id'],
    fields: values('id timestamp actorName actorRole action details ipAddress'),
  },
} satisfies Record<string, TableSpec>;

export type TableName = keyof typeof TABLES;
export const TABLE_NAMES = Object.keys(TABLES) as TableName[];

export const toColumn = (field: string) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
