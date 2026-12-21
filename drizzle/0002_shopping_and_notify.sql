CREATE TABLE `notification_prefs` (
	`userId` text PRIMARY KEY NOT NULL,
	`hour` integer,
	`scope` text DEFAULT 'all' NOT NULL,
	`lastSentOn` text,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `notification_prefs_hour_idx` ON `notification_prefs` (`hour`);--> statement-breakpoint
CREATE TABLE `shopping_items` (
	`id` text PRIMARY KEY NOT NULL,
	`spaceId` text NOT NULL,
	`title` text NOT NULL,
	`note` text,
	`taskId` text,
	`checkedAt` text,
	`checkedBy` text,
	`createdBy` text NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`seq` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `shopping_items_space_seq_idx` ON `shopping_items` (`spaceId`,`seq`);