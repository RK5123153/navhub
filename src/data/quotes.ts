/**
 * 「每日一句」本地语料。
 *
 * 全部为本地静态数据，不发任何网络请求。
 * 选取标准：短、克制、有画面感；中英各一句，互为呼应（多数是彼此的译写，
 * 少数是同一意境的两种表达），出处标注到作者或作品。
 *
 * 条数 40 条：配合「按自然日取模 + 换一个」，一个多月才会完整轮完一轮。
 */

/** 单条每日一句。 */
export interface DailyQuote {
  /** 中文句子（主视觉，加粗呈现）。 */
  zh: string;
  /** 英文句子（font-serif italic 呈现）。 */
  en: string;
  /** 出处 / 作者（font-serif italic 呈现）。 */
  source: string;
}

export const DAILY_QUOTES: DailyQuote[] = [
  {
    zh: '人生如逆旅，我亦是行人。',
    en: 'Life is a journey against the current; I too am only a passer-by.',
    source: '苏轼《临江仙·送钱穆父》',
  },
  {
    zh: '竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生。',
    en: 'With a bamboo staff and straw sandals I walk lighter than on horseback — what is there to fear?',
    source: '苏轼《定风波》',
  },
  {
    zh: '山重水复疑无路，柳暗花明又一村。',
    en: 'Where hills fold and streams double I doubt there is a way — then willows shade and flowers bloom: another village.',
    source: '陆游《游山西村》',
  },
  {
    zh: '行到水穷处，坐看云起时。',
    en: 'Walk until the stream runs out, then sit and watch the clouds rise.',
    source: '王维《终南别业》',
  },
  {
    zh: '采菊东篱下，悠然见南山。',
    en: 'Picking chrysanthemums by the eastern hedge, I catch sight of the southern hills.',
    source: '陶渊明《饮酒·其五》',
  },
  {
    zh: '纸上得来终觉浅，绝知此事要躬行。',
    en: 'What is learned from paper stays shallow; to truly know it, you must do it yourself.',
    source: '陆游《冬夜读书示子聿》',
  },
  {
    zh: '少年易老学难成，一寸光阴不可轻。',
    en: 'Youth fades faster than learning is won; not an inch of time should be spent lightly.',
    source: '朱熹《劝学诗》',
  },
  {
    zh: '不畏浮云遮望眼，只缘身在最高层。',
    en: 'I do not fear the drifting clouds that hide the view — only because I stand on the highest floor.',
    source: '王安石《登飞来峰》',
  },
  {
    zh: '人间有味是清欢。',
    en: 'The truest flavor of this world is a plain, quiet delight.',
    source: '苏轼《浣溪沙》',
  },
  {
    zh: '凡是过去，皆为序章。',
    en: 'All that is past is prologue.',
    source: '莎士比亚《暴风雨》',
  },
  {
    zh: '我们都在阴沟里，但仍有人仰望星空。',
    en: 'We are all in the gutter, but some of us are looking at the stars.',
    source: '王尔德《温德米尔夫人的扇子》',
  },
  {
    zh: '既然选择了远方，便只顾风雨兼程。',
    en: 'Having chosen the far shore, press on through wind and rain.',
    source: '汪国真《热爱生命》',
  },
  {
    zh: '从前慢，车、马、邮件都慢，一生只够爱一个人。',
    en: 'It was slow back then — carriages, horses, letters — one life was only enough to love one person.',
    source: '木心《从前慢》',
  },
  {
    zh: '岁月不饶人，我亦未曾饶过岁月。',
    en: 'The years spare no one; I have not spared the years either.',
    source: '木心',
  },
  {
    zh: '所谓自由，不是随心所欲，而是自我主宰。',
    en: 'Freedom is not doing as you please, but being the master of yourself.',
    source: '康德',
  },
  {
    zh: '世界上最宽阔的是海洋，比海洋更宽阔的是天空，比天空更宽阔的是人的胸怀。',
    en: 'Wider than the ocean is the sky; wider than the sky is the human heart.',
    source: '雨果《悲惨世界》',
  },
  {
    zh: '人生天地之间，若白驹过隙，忽然而已。',
    en: 'Life between heaven and earth passes like a white horse through a gap — sudden, and then gone.',
    source: '《庄子·知北游》',
  },
  {
    zh: '落霞与孤鹜齐飞，秋水共长天一色。',
    en: 'Sunset clouds fly level with a lone wild duck; autumn water shares one color with the vast sky.',
    source: '王勃《滕王阁序》',
  },
  {
    zh: '先天下之忧而忧，后天下之乐而乐。',
    en: 'Worry before the world worries; rejoice after the world rejoices.',
    source: '范仲淹《岳阳楼记》',
  },
  {
    zh: '读书破万卷，下笔如有神。',
    en: 'Read ten thousand volumes, and your brush will move as if divinely helped.',
    source: '杜甫《奉赠韦左丞丈二十二韵》',
  },
  {
    zh: '随风潜入夜，润物细无声。',
    en: 'It slips into the night with the wind and moistens all things without a sound.',
    source: '杜甫《春夜喜雨》',
  },
  {
    zh: '海内存知己，天涯若比邻。',
    en: 'A true friend lives within the seas; the farthest horizon is still next door.',
    source: '王勃《送杜少府之任蜀州》',
  },
  {
    zh: '问渠那得清如许？为有源头活水来。',
    en: 'Why does the channel stay so clear? Because living water keeps flowing from its source.',
    source: '朱熹《观书有感》',
  },
  {
    zh: '天行健，君子以自强不息。',
    en: 'As heaven keeps moving without rest, so the noble one never stops striving.',
    source: '《周易·乾卦》',
  },
  {
    zh: '博观而约取，厚积而薄发。',
    en: 'Read widely but take little; store much but spend sparingly.',
    source: '苏轼《稼说送张琥》',
  },
  {
    zh: '一个人的生命应当这样度过：当他回首往事时，不会因为虚度年华而悔恨。',
    en: 'A life should be lived so that, looking back, one does not regret the years squandered.',
    source: '奥斯特洛夫斯基《钢铁是怎样炼成的》',
  },
  {
    zh: '我们必须尽可能广大地接受我们的存在。',
    en: 'We must accept our existence as completely as we possibly can.',
    source: '里尔克《给青年诗人的信》',
  },
  {
    zh: '生活不是等待风暴过去，而是学会在雨中起舞。',
    en: 'Life is not about waiting for the storm to pass; it is about learning to dance in the rain.',
    source: 'Vivian Greene',
  },
  {
    zh: '明日复明日，明日何其多。我生待明日，万事成蹉跎。',
    en: 'Tomorrow and tomorrow again — how many tomorrows. Waiting for tomorrow, I let everything slip away.',
    source: '钱鹤滩《明日歌》',
  },
  {
    zh: '黑夜给了我黑色的眼睛，我却用它寻找光明。',
    en: 'The dark night gave me dark eyes; I use them to look for light.',
    source: '顾城《一代人》',
  },
  {
    zh: '卑鄙是卑鄙者的通行证，高尚是高尚者的墓志铭。',
    en: 'Baseness is the passport of the base; nobility, the epitaph of the noble.',
    source: '北岛《回答》',
  },
  {
    zh: '一个人只拥有此生此世是不够的，他还应该拥有诗意的世界。',
    en: 'One life is not enough — one should also own a world made of poetry.',
    source: '王小波《万寿寺》',
  },
  {
    zh: '我思故我在。',
    en: 'I think, therefore I am.',
    source: '笛卡尔《方法论》',
  },
  {
    zh: '凡是能够说的，都能够说清楚；凡是不能谈论的，就应该保持沉默。',
    en: 'What can be said at all can be said clearly; whereof one cannot speak, thereof one must be silent.',
    source: '维特根斯坦《逻辑哲学论》',
  },
  {
    zh: '生活中没有什么可怕的东西，只有需要被理解的东西。',
    en: 'Nothing in life is to be feared, it is only to be understood.',
    source: '居里夫人',
  },
  {
    zh: '不要温和地走进那个良夜。',
    en: 'Do not go gentle into that good night.',
    source: '狄兰·托马斯',
  },
  {
    zh: '认识你自己。',
    en: 'Know thyself.',
    source: '德尔斐神庙箴言',
  },
  {
    zh: '没有什么比时间更宝贵，因为生命是由时间构成的。',
    en: 'Nothing is more precious than time, for life is made of it.',
    source: '塞涅卡',
  },
  {
    zh: '每一个不曾起舞的日子，都是对生命的辜负。',
    en: 'Every day without dancing is a day wasted.',
    source: '尼采',
  },
  {
    zh: '读书不是为了雄辩和驳斥，也不是为了轻信和盲从，而是为了思考和权衡。',
    en: 'Read not to contradict and confute, nor to believe and take for granted, but to weigh and consider.',
    source: '培根《随笔·论读书》',
  },
];
