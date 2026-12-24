using Microsoft.EntityFrameworkCore.Migrations;

namespace AiCareerDesk.Web.Data.Migrations;

public partial class AddJobImports : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>("ImportSource", "Jobs", maxLength: 80, nullable: true);
        migrationBuilder.AddColumn<string>("ImportUrl", "Jobs", maxLength: 2000, nullable: true);
        foreach (var key in new[] { "ImportKey", "ImportUrlKey" })
        {
            migrationBuilder.AddColumn<string>(key, "Jobs", maxLength: 64, nullable: true);
            migrationBuilder.CreateIndex($"IX_Jobs_OwnerId_{key}", "Jobs",
                new[] { "OwnerId", key }, unique: true, filter: $"[{key}] IS NOT NULL");
        }
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        foreach (var key in new[] { "ImportKey", "ImportUrlKey" })
        {
            migrationBuilder.DropIndex($"IX_Jobs_OwnerId_{key}", "Jobs");
            migrationBuilder.DropColumn(key, "Jobs");
        }
        migrationBuilder.DropColumn("ImportSource", "Jobs");
        migrationBuilder.DropColumn("ImportUrl", "Jobs");
    }
}
