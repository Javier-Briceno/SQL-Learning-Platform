import { Controller, Post, Delete, Param, UploadedFile, Get, UseInterceptors, Body, UseGuards, Request } from '@nestjs/common';
import { SqlService } from './sql.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { Multer } from 'multer';
import { CheckQueryDto } from './check-query.dto';
import { GenerateTaskDto } from './generate-task.dto';
import { CreatePostgresDbDto, CreatePostgresDbResponse } from './create-database.dto';
import { ExecuteManipulationDto, ManipulationResult, DatabaseCopyInfo } from './manipulation-types.dto';
import { AuthGuard } from '@nestjs/passport';
import { Roles, RolesGuard } from '../auth/roles.guard';

// DTOs für Query Execution
interface QueryExecuteDto {
  query: string;
  database: string;
}

interface QueryResult {
  columns: string[];
  rows: any[];
  rowCount: number;
  executionTime?: number;
}

@Controller('sql')
@UseGuards(AuthGuard('jwt'), RolesGuard)
export class SqlController {

  constructor(private readonly sqlService: SqlService) { }

  @Post('upload')
  @Roles('TUTOR', 'ADMIN')
  @UseInterceptors(FileInterceptor('file'))
  async importSqlFile(@UploadedFile() file: Multer.File, @Request() req) {
    const sql = file.buffer.toString('utf8');
    const ownerId = req.user.id; // Tutor-ID aus JWT
    return this.sqlService.executeSqlFile(sql, ownerId);
  }

  // Neue Route für manuelle PostgreSQL-Datenbank-Erstellung
  @Post('create-database')
  @Roles('TUTOR', 'ADMIN')
  async createDatabase(@Body() createDbDto: CreatePostgresDbDto, @Request() req): Promise<CreatePostgresDbResponse> {
    return this.sqlService.createPostgresDatabase(createDbDto, req.user.id);
  }

  @Get('databases')
  @Roles('TUTOR', 'ADMIN')
  async getAllDatabases(@Request() req) {
    return await this.sqlService.listDatabases(req.user.id);
}

  @Delete('delete/:dbName')
  @Roles('TUTOR', 'ADMIN')
  async deleteDatabaseAlternative(@Param('dbName') dbName: string, @Request() req) {
    return this.sqlService.deleteDatabase(dbName, req.user.id);
  }

  // Neue Route für Query Execution
  @Post('execute')
  async executeQuery(@Body() queryDto: QueryExecuteDto, @Request() req): Promise<QueryResult> {
    return this.sqlService.executeQuery(queryDto.query, queryDto.database, req.user.id, req.user.role);
}

  @Post('check-query-matches-task')
async checkQueryMatchesTask(@Body() dto: CheckQueryDto, @Request() req): Promise<{ matches: boolean, aiAnswer: string }> {
  if (dto.dbName) {
    await this.sqlService.assertDatabaseAccess(dto.dbName, req.user.id, req.user.role);
  }
  try {
    if (!dto.taskDescription || !dto.sqlQuery || !dto.dbName) {
      return { matches: false, aiAnswer: 'Fehlende Eingaben.' };
    }
    const { matches, aiAnswer } = await this.sqlService.checkQueryMatchesTask(
      dto.taskDescription,
      dto.sqlQuery,
      dto.dbName
    );
    return { matches, aiAnswer };
  } catch (error) {
    return { matches: false, aiAnswer: 'Fehler bei der KI-Überprüfung.' };
  }
}

  @Get('inspect/:dbName')
  @Roles('TUTOR', 'ADMIN')
  async inspectDatabase(@Param('dbName') dbName: string, @Request() req) {
  await this.sqlService.assertOwnedDatabase(dbName, req.user.id);
  return this.sqlService.inspectDatabase(dbName);
}

  // Neue Route für vereinfachte Schema-Inspektion (nur Tabellen und Spalten mit Typen)
  @Get('inspect-schema/:dbName')
  @Roles('TUTOR', 'ADMIN')
  async inspectDatabaseSchema(@Param('dbName') dbName: string, @Request() req) {
    await this.sqlService.assertOwnedDatabase(dbName, req.user.id);
    return this.sqlService.inspectDatabaseSchema(dbName);
  }

  // Neue Route für PostgreSQL-Schema-Inspektion
  @Get('inspect-postgres/:dbName')
  async inspectPostgresDatabase(@Param('dbName') dbName: string, @Request() req) {
    return this.sqlService.inspectPostgresDatabase(dbName, req.user.id, req.user.role);
  }

  // Route zum Generieren von Aufgaben per KI
  @Post('generate-task')
  @Roles('TUTOR', 'ADMIN')
  async generateTask(@Body() dto: GenerateTaskDto, @Request() req): Promise<{ task: string, aiAnswer: string }> {

    const { topic, difficulty, database, noise } = dto;
    if (database) {
      await this.sqlService.assertOwnedDatabase(database, req.user.id);
    }
    
    // Überprüfen, ob die Eingaben vorhanden sind
    try {
      if (!dto.topic || !dto.difficulty || !dto.database || !dto.noise) {
        return { task: '', aiAnswer: 'Fehlende Eingaben.' };
      }
      // Aufruf der Service-Methode zur Generierung der Aufgabe
      const { taskDescription, sqlQuery } = await this.sqlService.generateTask(topic, difficulty, database, noise);
      // Rückgabe der generierten Aufgabe und der SQL-Abfrage
      return { task: taskDescription, aiAnswer: sqlQuery };
    } catch (error) {
      // Fehlerbehandlung
      return { task: '', aiAnswer: 'Fehler bei der KI-Aufgabenerstellung.' };
    }
  }

  @Post('evaluate-answer')
  @Roles('TUTOR', 'ADMIN')
  async evaluateAnswerWithAI(@Body() body: { aufgabe: string; antwort: string; dbName: string }, @Request() req): Promise<{ feedback: string; korrekt: boolean }> {
    await this.sqlService.assertDatabaseAccess(body.dbName, req.user.id, req.user.role);
    return this.sqlService.evaluateAnswerWithAI(body.aufgabe, body.antwort, body.dbName);
  }

  @Post('evaluate-submission')
  @Roles('TUTOR', 'ADMIN')
  async evaluateSubmissionWithAI(
    @Body() body: {
      aufgaben: {
        aufgabe: string;
        antwort: string;
        feedback: string;
        bestanden: boolean;
      }[];
    }
  ) {
    return this.sqlService.evaluateSubmissionWithAI(body.aufgaben);
  }

  // ===== NEUE MANIPULATION ENDPUNKTE =====

  // Datenbankmanipulation mit automatischem Kopie-System
  @Post('execute-manipulation')
  async executeManipulation(@Body() dto: ExecuteManipulationDto, @Request() req): Promise<ManipulationResult> {
    return this.sqlService.executeManipulation(dto, req.user.id, req.user.role);
  }

  // Informationen über die aktuelle Datenbank-Kopie
  @Get('database-copy-info/:database')
  async getDatabaseCopyInfo(@Param('database') database: string, @Request() req): Promise<DatabaseCopyInfo | null> {
    return this.sqlService.getDatabaseCopyInfo(database, req.user.id);
  }

  // Datenbank-Kopie zurücksetzen
  @Post('reset-database-copy/:database')
  async resetDatabaseCopy(@Param('database') database: string, @Request() req): Promise<{ success: boolean, message: string }> {
    return this.sqlService.resetDatabaseCopy(database, req.user.id);
  }

  // Abgelaufene Kopien aufräumen (Admin-Only)
  @Post('cleanup-expired-copies')
  @Roles('ADMIN')
  async cleanupExpiredCopies(): Promise<{ deleted: number, message: string }> {
    return this.sqlService.cleanupExpiredCopies();
  }

}