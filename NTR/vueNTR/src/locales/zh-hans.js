// Simplified Chinese translations
export const zhHans = {
  common: { yes: '是', cancel: '取消' },
  history: {
    pregameHeader: '开局前', setupHeader: '部署', turnHeader: '第 {number} 回合',
    welcome: '欢迎来到拿破仑的胜利',
    finalScore: '最终比分', empty: '暂无历史', actions: { ChooseSide: '选择了阵营', PlaceBid: '出价了', PassBid: '放弃出价', DeployArmy: '部署了军队', Move: '移动了', Attach: '将一个单位编入指挥官麾下', ThreatenAttack: '威胁发动攻击', DeclareDefense: '选择防御', DeclareFeint: '宣布佯攻', PressAttack: '继续进攻', LeadDefense: '指定了领头的防御单位', DeclareAttack: '宣布了攻击', CounterAttack: '发动了反击', AssignLosses: '分配了损失', Regroup: '重新集结', Advance: '推进了', Retreat: '撤退了', Occupy: '占领了该地区', EndTurn: '结束了回合', AcknowledgeReveal: '确认了被揭示的骑兵', StayInReserve: '留在预备队' } , report: {
    leadersLabel: '领军',
    counterLabel: '反击',
    lossesLabel: '损失', leaders: '进攻先锋：{units}', counter: '反击单位：{units}', final: '最终结果 {result}：{side} 获胜', losses: '{side} 损失：{units}', morale: '{side} 士气：{change}' }, findCurrent: "定位当前步骤", replayMode: "回放模式 - 点击条目跳转到该时间点"},
  replay: { failed: '无法回放此对局。', readOnly: '回放：查看时不能行动。', opening: '开局位置', title: '回放', first: '第一步', prev: '上一步', next: '下一步', last: '最后一步' , exitReplay: "退出回放", moveUi: "将回放栏移到顶部或底部", backToMyLastMove: "回到我的上一步", copyUrl: "复制此步骤的 URL", copiedToClipboard: "已复制到剪贴板：{url}", stepAria: '回放步骤'},
  player: {
    acting: '行动中', you: ' (你)', missing: ' (缺席)', kicked: ' (被踢)', alliedMorale: '联军士气', frenchMorale: '法军士气', choosingSides: '选择阵营' },
  action: { undo: '撤销', reset: '重置', endTurn: '结束回合', suggestedDeployment: '使用建议部署', confirmPass: '确定结束回合？这将结束你的阶段。', alliedTurn: '联军回合', frenchTurn: '法军回合', waiting: '等待对手...', gameOver: '游戏结束' },
  map: {
    legendBlock: '封锁通道', strength: '兵力 {n}', moveHere: '移动到此', blockHere: '封锁此通道', threatHere: '在此威胁攻击', retreatHere: '撤退到此', moved: '本回合已移动', seen: '已被敌方看到', fixed: '固定', legendMove: '移动', legendRoad: '道路行军', legendThreat: '威胁', locale: '区域', capacity: '容量', orientation: '地图方向', north: '北', viewAllies: '联军', viewFrench: '法军', turnMoves: '本回合移动', tools: '地图', localeNumbers: '区域编号', capacities: '容量', approachBars: '通道', hideUnits: '隐藏单位', resetView: '重置视图', allied: '联军', french: '法军', objective: '目标', fogged: '战争迷雾' },
  units: { UNKNOWN: '未知板块', COMMANDER: '指挥官', INFANTRY: '步兵', GUARD_INFANTRY: '卫队步兵', CAVALRY: '骑兵', ARTILLERY: '炮兵' },
  approach: { wide: '宽', narrow: '窄' },
  phases: { pregame: '开局前', alliedTurn: '联军回合', frenchTurn: '法军回合', gameOver: '游戏结束' },
  victory: {
    winnerBadge: '胜者', winner: '{name} 获胜', Decisive: '决定性胜利', Marginal: '边缘胜利', resignation: '认输' },
  pregame: { bidHint: '出价一个 {min} 到 {max} 之间的整数。', highBid: '最高出价', noBid: '尚无出价', waitingBid: '{name} 正在出价。', bid: '出价', pass: '放弃', wonAuction: '{name} 以 {bid} 赢得竞价，现在选择阵营。', chooseHint: '{name} 正在选择阵营。', waitingChoose: '等待 {name} 选择阵营。', commandSide: '指挥{side}——初始士气 {morale}', bidApplies: '获胜出价 {bid} 将从所选军队的士气中扣除。' },
  step: { Bidding: '士气竞价', ChoosingSide: '选择阵营', AlliedSetup: '盟军部署', FrenchSetup: '法军部署', Commanding: '指挥', RideRevealed: '骑兵已揭示', EndingRide: '结束骑兵行军', DefenseResponse: '防御回应', FeintDecision: '佯攻或强攻', DefenseDeclaration: '指定防御先锋', AttackDeclaration: '宣告攻击', CounterAttackDecision: '反击', ResolvingAttack: '结算攻击', Retreating: '撤退', Occupying: '占领区域', EndOfGame: '游戏结束', decision: { OddLoss: '分配奇数损失', ExcessLosses: '分配多余损失', Regroup: '重整', Advance: '推进' } },
  err: { bid: '请检查出价：必须是高于最高出价的整数，且不超过上限。', sideChoice: '无法选择该阵营或该出价。', santon: '在桑东山上不允许这样做。', noCommands: '该行动已没有剩余命令。', full: '该区域容纳不了这么多单位。', lastUnit: '指挥官至少要保留一个单位。', fixedBattery: '固定炮兵连不能这样做。', alreadyMoved: '这些单位本回合不能再次受令。', notReachable: '从这里无法到达该处。', road: '道路不允许这样移动。', enemy: '敌军阵地阻挡了此行动。', reinforcement: '援军到达后只能经道路进入。', night: '夜间不能进攻。', guard: '近卫军不允许这样做。', artillery: '炮兵在此不能这样做。', leaders: '请检查先锋单位。', leadersTooMany: '先锋单位过多：宽通道可派两个，窄通道或窄正面攻击只能派一个。', leadersSameType: '两个先锋单位必须是同一类型。', leadersGuardPair: '近卫步兵不能与其他步兵搭配。', leadersSameCorps: '预备队中的两个单位只有属于同一军团时才能搭配。', leadersTooWeak: '兵力为一的单位不能在此担任先锋。', leadersObstructed: '骑兵不能越过受阻通道担任先锋或反击。', leadersCorpsArtillery: '炮兵不能在军团移动发起的攻击中担任先锋。', leadersArtilleryPosition: '炮兵只有在封锁攻击通道时才能担任攻击先锋。', leadersArtilleryResting: '炮兵暂时还不能再次从该通道担任攻击先锋。', leadersGuardAttack: '近卫军攻击必须由近卫步兵担任先锋。', counterInfantry: '只有当进攻方占优时步兵才能反击。', counterArtillery: '炮兵不能反击。', deployment: '请检查军团：每个单位只属于一个军团，且符合规模限制。', losses: '请检查分配的损失。', retreat: '请检查撤退方案。', other: '不允许：{reason}' },
  setup: {
    moving: '将该单位移到军',
    detached: '已分遣',
    detachedCount: '已分遣 {n}/{max} 个单位', hint: '为每位指挥官分配军团并选择驻地。法军还要分遣单位并指定固定炮兵连。', reinforcement: '稍后到达', locale: '区域', stand: '驻守', reserve: '预备队', offMap: '从地图外开始', unit: '单位', corps: '军团', detach: '分遣至', withCorps: '随军团', battery: '固定炮兵连', batteryBlocks: '固定炮兵连封锁', santonReserve: '在桑东山预备队：可从任意通道担任先锋。', confirm: '确认部署' },
  command: { round: '第 {number} / {total} 回合 · {label}', night: '夜间', corpsLeft: '剩余军团命令', independentLeft: '剩余单位命令', unlimited: '不限', revealedRide: '上回合行军的敌军骑兵已被揭示。', acknowledge: '继续', endRide: '这支骑兵无法再前进：请在预备队或通道上结束。', pick: '在地图上点击你的一个军团或分遣单位。', kind: '命令', Corps: '军团', Detach: '分遣', Unit: '单位移动', legend: '绿色：移动。蓝色：道路行军。粗深绿虚线：封锁通道。红色点线：威胁攻击。', threatenAcross: '威胁经 {approach} 发动攻击', guardAttack: '近卫军攻击，使用', noGuard: '不进行近卫军攻击', threaten: '威胁攻击', attach: '将单位编入指挥官', offMap: '地图外', arrives: '到达', stay: '留在预备队', route: '选择道路：', routeTo: '选择前往 {place} 的道路：', entering: '点击单位以选择哪些进场：' },
  cost: { HeavyCavalryCommitted: '重骑兵投入', GuardCommitted: '近卫军投入', GuardAttackDefeated: '近卫军攻击被击退', morale: '士气', total: '代价', initial: '初始结果' },
  attack: { across: '{side} 经 {approach} 发动攻击', guardAttack: '近卫军攻击：不能是佯攻，且兵力为一或二的每个防御先锋少计一点。', defenders: '防御单位', defenseLeaders: '先锋', attackLeaders: '攻击先锋', feinted: '这次攻击是佯攻。', waiting: '等待 {side} 决定。', defendHint: '指定参与防御的预备队单位，或选择撤退。', defend: '防御', retreatInstead: '改为撤退', feintHint: '在地图上或下方选择进攻单位。强攻，或宣布佯攻。', leadHint: '指定防御先锋单位（将被翻开）。', lead: '以这些单位为先锋', leadNone: '不设先锋', counterHint: '最多指定两个单位进行反击。', counter: '反击', counterNone: '不反击', oddLoss: '选择承受奇数损失的先锋单位。', excessLoss: '将 {amount} 步损失分配给其他单位。', assign: '分配损失', regroupHint: '为每位指挥官选择留下的单位。', regroup: '重整', advanceHint: '选择推进到通道的单位（及指挥官）。', advance: '推进', retreatHint: '设定撤退：损失、目的地以及随每位指挥官保留的单位。', retreatMapHint: '选择一支撤退单位，然后点击地图上高亮的地点。', retreatSelect: '选择 {unit} 撤退', owes: '必须损失', loss: '损失步数', destination: '撤退至', lost: '损失（无空间）', keepWith: '留在 {name} 处', retreat: '撤退', declareHint: '选择进攻单位、命令、宽度和先锋单位。', occupyHint: '选择进入该区域的棋子。', group: { approach: '在通道上', reserve: '预备队', riding: '沿道路继续行军', road: '可经道路赶到的骑兵' }, leads: '先锋', roadHalt: '一个骑兵军团在攻击前停在道路上。', feintEnd: '佯攻结束于', onApproach: '通道上', feint: '佯攻', press: '强攻', width: '攻击宽度', target: '被打击的先锋', attack: '攻击', artilleryStays: '炮兵原地不动', occupy: '占领' },
  topMenu: { home: '首页', chat: '聊天', bug: '错误', next: '下一局', nextGame: '下一局游戏', savingMove: '正在保存行动…', rules: '规则', notes: '笔记', history: '历史', replay: '回放', rewind: '回退', timeToNextKickout: '距离下次踢出：', zoomIn: '放大', zoomOut: '缩小', fitMap: '适应', fitMapTitle: '地图填满面板之间的空间', kickoutImminent: '即将被踢出!' },
  chat: { aria: '游戏聊天', title: '发送消息', messageAria: '聊天消息', sending: '正在发送…', send: '发送' },
  notes: { title: '个人游戏笔记', private: '只有你能看到这些笔记', aria: '个人游戏笔记', saving: '正在保存…', save: '保存', clear: '清除', close: '关闭' },
  bug: { title: '错误报告', intro: '如果遇到任何问题，请提交错误报告，并尽可能详细说明。', data: '游戏数据将随报告一起提交。', submitting: '正在提交错误报告...', submit: '提交', required: '请输入错误报告' },
  rewind: { intro: '任何玩家都可以随时回退游戏。', courtesy: '请保持礼貌，仅在绝对必要时回退——请发送聊天消息通知其他玩家。', misuse: '滥用此功能将导致回退需要所有玩家同意。', rewind: '回退', previousTurn: '回退到上一个保存的回合', statsIntro: '如果所有玩家同意，本局可以从统计中排除（不计入胜负）', votesPlayers: '票数：{votes} - 玩家：{players}', voteExclude: '投票将本局排除出统计', deleteIntro: '如果所有玩家同意，本局将被删除', voteDelete: '投票删除本局' },
  resign: { title: '认输', question: '确定要认输吗？认输会破坏剩余玩家的游戏平衡。', carryOn: '如果可能的话，请继续游戏。', aim: '即使你认为无法获胜，你仍然可以争取更好的最终排名。', resignGame: '退出本局游戏', confirm: '确认认输', keepPlaying: '继续游戏', sync: '对局在此期间已变化；请刷新后重试。', failed: '认输未被记录。请刷新后重试。' },
  kickout: { timedOut: '{player} 的时间已用完。', flexTime: '{player} 正在使用 Flex-Time：距离踢出还剩 {time}。', warning: '踢出 {player} 将结束游戏并由你获胜。此操作无法撤销。', kickOut: '踢出 {player}', keep: '让 {player} 留在游戏中', failed: '踢出请求失败。请刷新后重试。' },
  historyTab: { aria: '游戏历史', oldestFirst: '最早在前', newestFirst: '最新在前' },
  footer: { credit: '《拿破仑的胜利》是 Bowen Simmons 设计的方块战棋游戏，出版商：', implementation: 'Online Board Gamers 实现，作者 Mihai & DodgerB。已获授权。', icons: '菜单图标来自' },
  io: { chatError: '发送聊天消息时出错', notesError: '保存笔记时出错', notesWebmaster: '抱歉，出现问题。请直接发邮件给网站管理员', bugSubmitted: '你的错误报告已提交', voteError: '投票时出错；请联系管理员', movedFirst: '另一名玩家已先行动——正在载入最新局面。', saveError: '无法保存行动。请重新载入游戏。', rewindError: '无法回退游戏。请刷新后重试。' },
  app: { loading: '加载中…' },
  inspector: { title: '此处单位', empty: '点击地图上的一组单位以查看详情。', revealed: '已翻开', hidden: '隐藏（敌方）', marks: '色条上的标记', detached: '分遣单位', short: '分遣' },
}
