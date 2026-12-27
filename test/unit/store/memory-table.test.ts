import { memoryTable } from "@/platform/store/memory-table";

import { describeTable } from "../../support/table-contract";

describeTable("the in-memory table", memoryTable);
